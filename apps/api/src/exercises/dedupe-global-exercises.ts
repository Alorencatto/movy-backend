import type { PrismaClient } from '@prisma/client';
import { normalizeExerciseName, titleCaseExerciseName } from './exercise-name.util';

/**
 * Merges global exercises that collide on normalized name into a single canonical row.
 * Prefer the oldest ACTIVE global (stable UUID from pilot seed when present).
 * Remaps workout/session/media/muscle refs before archiving duplicates.
 */
export async function dedupeGlobalExercises(prisma: PrismaClient): Promise<{
  groups: number;
  merged: number;
}> {
  const globals = await prisma.exercise.findMany({
    where: { ownerId: null, status: 'ACTIVE' },
    select: { id: true, name: true, createdAt: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });

  const groups = new Map<string, typeof globals>();
  for (const ex of globals) {
    const key = normalizeExerciseName(ex.name);
    if (!key) continue;
    const list = groups.get(key) ?? [];
    list.push(ex);
    groups.set(key, list);
  }

  let merged = 0;
  for (const [, list] of groups) {
    const canonical = list[0]!;
    const canonicalName = titleCaseExerciseName(canonical.name);
    if (canonical.name !== canonicalName) {
      await prisma.exercise.update({
        where: { id: canonical.id },
        data: { name: canonicalName },
      });
    }

    for (const dup of list.slice(1)) {
      await prisma.$transaction(async (tx) => {
        await tx.workoutExercise.updateMany({
          where: { exerciseId: dup.id },
          data: { exerciseId: canonical.id },
        });
        await tx.sessionExercise.updateMany({
          where: { exerciseId: dup.id },
          data: { exerciseId: canonical.id },
        });

        const muscles = await tx.exerciseMuscle.findMany({ where: { exerciseId: dup.id } });
        for (const m of muscles) {
          await tx.exerciseMuscle.upsert({
            where: {
              exerciseId_muscleId: { exerciseId: canonical.id, muscleId: m.muscleId },
            },
            update: {},
            create: {
              exerciseId: canonical.id,
              muscleId: m.muscleId,
              role: m.role,
            },
          });
        }
        await tx.exerciseMuscle.deleteMany({ where: { exerciseId: dup.id } });

        const media = await tx.exerciseMedia.findMany({ where: { exerciseId: dup.id } });
        for (const row of media) {
          const exists = await tx.exerciseMedia.findUnique({
            where: {
              exerciseId_mediaAssetId: {
                exerciseId: canonical.id,
                mediaAssetId: row.mediaAssetId,
              },
            },
          });
          if (!exists) {
            const last = await tx.exerciseMedia.findFirst({
              where: { exerciseId: canonical.id },
              orderBy: { position: 'desc' },
              select: { position: true },
            });
            await tx.exerciseMedia.create({
              data: {
                exerciseId: canonical.id,
                mediaAssetId: row.mediaAssetId,
                position: (last?.position ?? 0) + 1,
              },
            });
          }
        }
        await tx.exerciseMedia.deleteMany({ where: { exerciseId: dup.id } });

        await tx.exercise.update({
          where: { id: dup.id },
          data: { status: 'ARCHIVED', name: `${dup.name} (duplicado)` },
        });
      });
      merged += 1;
    }
  }

  return { groups: [...groups.values()].filter((g) => g.length > 1).length, merged };
}
