import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { ExerciseType, MuscleRole, PrismaClient } from '@prisma/client';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { validateEnv, type EnvConfig } from '../src/config/env.schema';
import { normalizeExerciseName, titleCaseExerciseName } from '../src/exercises/exercise-name.util';
import { BlobStorageProvider } from '../src/media/storage/blob-storage.provider';
import { LocalStorageProvider } from '../src/media/storage/local-storage.provider';
import { S3StorageProvider } from '../src/media/storage/s3-storage.provider';

type CatalogRow = [string, string, string | null, string[], string[], string];

const revision = '1932bd844ae839ec2d9bcdc95be43f49636ee0d4';
const source = 'https://github.com/yuhonas/free-exercise-db';
const attribution = 'Free Exercise DB (yuhonas et al.)';
const pilotIds: Record<string, number> = {
  Barbell_Squat: 1,
  'Barbell_Bench_Press_-_Medium_Grip': 2,
  Bent_Over_Barbell_Row: 3,
  Romanian_Deadlift: 4,
  Pushups: 5,
  Plank: 6,
  Running_Treadmill: 7,
  Jogging_Treadmill: 8,
};
const muscleMap: Record<string, [slug: string, name: string, category: string]> = {
  abdominals: ['core', 'Core', 'core'],
  abductors: ['abductors', 'Abdutores', 'legs'],
  adductors: ['adductors', 'Adutores', 'legs'],
  biceps: ['biceps', 'Bíceps', 'arms'],
  calves: ['calves', 'Panturrilha', 'legs'],
  chest: ['chest', 'Peitoral', 'chest'],
  forearms: ['forearms', 'Antebraços', 'arms'],
  glutes: ['glutes', 'Glúteos', 'legs'],
  hamstrings: ['hamstrings', 'Posteriores de Coxa', 'legs'],
  lats: ['back', 'Dorsais', 'back'],
  'lower back': ['lower-back', 'Lombar', 'back'],
  'middle back': ['mid-back', 'Meio das costas', 'back'],
  neck: ['neck', 'Pescoço', 'mobility'],
  quadriceps: ['quadriceps', 'Quadríceps', 'legs'],
  shoulders: ['shoulders', 'Ombros', 'shoulders'],
  traps: ['traps', 'Trapézio', 'back'],
  triceps: ['triceps', 'Tríceps', 'arms'],
};

function catalogId(key: string): string {
  const hex = createHash('sha256').update(`movy:exercise-catalog:${key}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const prisma = new PrismaClient();

async function seed(): Promise<void> {
  const config = new ConfigService<EnvConfig, true>(validateEnv(process.env));
  const driver = config.get('STORAGE_DRIVER');
  const storage = driver === 'blob' ? new BlobStorageProvider()
    : driver === 's3' ? new S3StorageProvider(config)
      : new LocalStorageProvider(config);
  const rows = JSON.parse(await readFile('prisma/exercise-catalog.json', 'utf8')) as CatalogRow[];
  const muscles = new Map<string, string>();
  for (const [original, [slug, name]] of Object.entries(muscleMap)) {
    const entry = await prisma.muscle.upsert({
      where: { slug }, update: {}, create: { slug, name }, select: { id: true },
    });
    muscles.set(original, entry.id);
  }

  // Limit simultaneous downloads and writes. Each exercise becomes visible only after upload.
  for (let index = 0; index < rows.length; index += 6) {
    await Promise.all(rows.slice(index, index + 6).map(async (row) => {
      const [name, category, equipment, primary, secondary, image] = row;
      const exerciseKey = image.split('/')[0];
      const pilot = pilotIds[exerciseKey];
      const id = pilot ? `10000000-0000-4000-8000-${String(pilot).padStart(12, '0')}`
        : catalogId(exerciseKey);
      const mediaId = catalogId(image);
      const storageKey = `${mediaId}.jpg`;
      const url = `https://raw.githubusercontent.com/yuhonas/free-exercise-db/${revision}/exercises/${image.split('/').map(encodeURIComponent).join('/')}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`Could not download ${image}: HTTP ${res.status}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
        throw new Error(`Invalid JPEG: ${image}`);
      }
      await storage.save(storageKey, bytes);

      const canonicalName = titleCaseExerciseName(name);
      const details = {
        name: canonicalName,
        category: category === 'stretching' ? 'mobility'
          : category === 'cardio' ? 'cardio' : muscleMap[primary[0]][2],
        exerciseType: category === 'stretching' || canonicalName.startsWith('Prancha') ? ExerciseType.TIME
          : category === 'cardio' ? ExerciseType.DISTANCE
            : equipment === 'body only' ? ExerciseType.BODYWEIGHT : ExerciseType.REPS,
      };
      const metadata = { storageKey, mimeType: 'image/jpeg', byteSize: bytes.length, source, license: 'Unlicense', attribution };
      // Idempotent by normalized name: reuse existing ACTIVE global when present.
      const existingByName = await prisma.exercise.findFirst({
        where: {
          ownerId: null,
          status: 'ACTIVE',
          nameNormalized: normalizeExerciseName(canonicalName),
        },
        select: { id: true },
      });
      const exerciseId = existingByName?.id ?? id;
      await prisma.$transaction(async (tx) => {
        await tx.exercise.upsert({
          where: { id: exerciseId },
          update: { name: details.name, category: details.category, exerciseType: details.exerciseType },
          create: { id: exerciseId, ...details },
        });
        await tx.mediaAsset.upsert({ where: { id: mediaId }, update: metadata, create: { id: mediaId, ...metadata } });
        for (const [group, role] of [[primary, MuscleRole.PRIMARY], [secondary, MuscleRole.SECONDARY]] as const) {
          for (const muscle of group) {
            const muscleId = muscles.get(muscle);
            if (!muscleId) throw new Error(`Unknown catalog muscle: ${muscle}`);
            await tx.exerciseMuscle.upsert({
              where: { exerciseId_muscleId: { exerciseId, muscleId } },
              update: {}, create: { exerciseId, muscleId, role },
            });
          }
        }
        const attached = await tx.exerciseMedia.findUnique({
          where: { exerciseId_mediaAssetId: { exerciseId, mediaAssetId: mediaId } },
        });
        if (!attached) {
          const last = await tx.exerciseMedia.findFirst({
            where: { exerciseId }, orderBy: { position: 'desc' }, select: { position: true },
          });
          await tx.exerciseMedia.create({
            data: { exerciseId, mediaAssetId: mediaId, position: (last?.position ?? 0) + 1 },
          });
        }
      });
    }));
  }
  console.log(`Seeded ${rows.length} global exercises with a demonstration.`);
}

seed().catch((error) => {
  console.error('Exercise catalog seed failed:', error);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
