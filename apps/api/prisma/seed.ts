import { ExerciseType, MuscleRole, PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { dedupeGlobalExercises } from '../src/exercises/dedupe-global-exercises';
import { titleCaseExerciseName } from '../src/exercises/exercise-name.util';

const prisma = new PrismaClient();

/** Catalog author for Movy system templates (login disabled). */
const SYSTEM_AUTHOR_ID = '00000000-0000-4000-8000-0000000000aa';
const SYSTEM_AUTHOR_EMAIL = 'system@movytreinos.internal';
/** Unusable argon2id placeholder (same pattern as auth bootstrap). */
const UNUSABLE_PASSWORD_HASH =
  '$argon2id$v=19$m=65536,t=3,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

const SYSTEM_TEMPLATE_FULL_BODY_ID = '20000000-0000-4000-8000-000000000001';
const SYSTEM_TEMPLATE_HYPERTROPHY_A_ID = '20000000-0000-4000-8000-000000000002';

const MUSCLES = [
  { slug: 'chest', name: 'Peitoral' },
  { slug: 'back', name: 'Dorsais' },
  { slug: 'quadriceps', name: 'Quadríceps' },
  { slug: 'hamstrings', name: 'Posteriores de Coxa' },
  { slug: 'glutes', name: 'Glúteos' },
  { slug: 'shoulders', name: 'Ombros' },
  { slug: 'biceps', name: 'Bíceps' },
  { slug: 'triceps', name: 'Tríceps' },
  { slug: 'core', name: 'Core' },
  { slug: 'calves', name: 'Panturrilha' },
] as const;

const PILOT_EXERCISES: Array<{
  id: string;
  name: string;
  category: string;
  exerciseType: ExerciseType;
  instructions: string;
  muscles: Array<{ slug: string; role: MuscleRole }>;
}> = [
  {
    id: '10000000-0000-4000-8000-000000000001',
    name: 'Agachamento Livre',
    category: 'legs',
    exerciseType: ExerciseType.REPS,
    instructions: 'Pés na largura dos ombros, coluna neutra, desça controladamente até a paralela.',
    muscles: [
      { slug: 'quadriceps', role: MuscleRole.PRIMARY },
      { slug: 'glutes', role: MuscleRole.PRIMARY },
      { slug: 'core', role: MuscleRole.SECONDARY },
    ],
  },
  {
    id: '10000000-0000-4000-8000-000000000002',
    name: 'Supino Reto com Barra',
    category: 'chest',
    exerciseType: ExerciseType.REPS,
    instructions: 'Escápulas retraídas, desça a barra até tocar levemente o meio do peitoral e empurre.',
    muscles: [
      { slug: 'chest', role: MuscleRole.PRIMARY },
      { slug: 'triceps', role: MuscleRole.SECONDARY },
      { slug: 'shoulders', role: MuscleRole.SECONDARY },
    ],
  },
  {
    id: '10000000-0000-4000-8000-000000000003',
    name: 'Remada Curvada',
    category: 'back',
    exerciseType: ExerciseType.REPS,
    instructions: 'Tronco inclinado com coluna estável, puxe a barra em direção ao abdômen.',
    muscles: [
      { slug: 'back', role: MuscleRole.PRIMARY },
      { slug: 'biceps', role: MuscleRole.SECONDARY },
    ],
  },
  {
    id: '10000000-0000-4000-8000-000000000004',
    name: 'Levantamento Terra Romeno',
    category: 'legs',
    exerciseType: ExerciseType.REPS,
    instructions: 'Joelhos semiflexionados, empurre o quadril para trás mantendo a barra próxima às pernas.',
    muscles: [
      { slug: 'hamstrings', role: MuscleRole.PRIMARY },
      { slug: 'glutes', role: MuscleRole.PRIMARY },
      { slug: 'back', role: MuscleRole.SECONDARY },
    ],
  },
  {
    id: '10000000-0000-4000-8000-000000000005',
    name: 'Flexão de Braços',
    category: 'chest',
    exerciseType: ExerciseType.BODYWEIGHT,
    instructions: 'Corpo alinhado da cabeça aos calcanhares, desça controlando o movimento.',
    muscles: [
      { slug: 'chest', role: MuscleRole.PRIMARY },
      { slug: 'triceps', role: MuscleRole.SECONDARY },
      { slug: 'core', role: MuscleRole.SECONDARY },
    ],
  },
  {
    id: '10000000-0000-4000-8000-000000000006',
    name: 'Prancha Isométrica',
    category: 'core',
    exerciseType: ExerciseType.TIME,
    instructions: 'Antebraços apoiados, mantenha abdômen e glúteos contraídos sem deixar o quadril cair.',
    muscles: [{ slug: 'core', role: MuscleRole.PRIMARY }],
  },
  {
    id: '10000000-0000-4000-8000-000000000007',
    name: 'Corrida',
    category: 'cardio',
    exerciseType: ExerciseType.DISTANCE,
    instructions: 'Corrida contínua. Ajuste pace e distância conforme a prescrição do treino.',
    muscles: [
      { slug: 'quadriceps', role: MuscleRole.PRIMARY },
      { slug: 'hamstrings', role: MuscleRole.SECONDARY },
      { slug: 'calves', role: MuscleRole.SECONDARY },
      { slug: 'glutes', role: MuscleRole.SECONDARY },
    ],
  },
  {
    id: '10000000-0000-4000-8000-000000000008',
    name: 'Trote',
    category: 'cardio',
    exerciseType: ExerciseType.DISTANCE,
    instructions: 'Trote leve / recuperação ativa. Ritmo conversacional.',
    muscles: [
      { slug: 'quadriceps', role: MuscleRole.PRIMARY },
      { slug: 'calves', role: MuscleRole.SECONDARY },
    ],
  },
];

async function main(): Promise<void> {
  const muscleMap = new Map<string, string>();
  for (const m of MUSCLES) {
    const upserted = await prisma.muscle.upsert({
      where: { slug: m.slug },
      update: { name: m.name },
      create: { slug: m.slug, name: m.name },
      select: { id: true, slug: true },
    });
    muscleMap.set(upserted.slug, upserted.id);
  }

  for (const ex of PILOT_EXERCISES) {
    const name = titleCaseExerciseName(ex.name);
    await prisma.exercise.upsert({
      where: { id: ex.id },
      update: {
        name,
        category: ex.category,
        exerciseType: ex.exerciseType,
        instructions: ex.instructions,
        status: 'ACTIVE',
        ownerId: null,
      },
      create: {
        id: ex.id,
        ownerId: null,
        name,
        category: ex.category,
        exerciseType: ex.exerciseType,
        instructions: ex.instructions,
        status: 'ACTIVE',
      },
    });

    for (const m of ex.muscles) {
      const muscleId = muscleMap.get(m.slug);
      if (!muscleId) continue;
      await prisma.exerciseMuscle.upsert({
        where: {
          exerciseId_muscleId: {
            exerciseId: ex.id,
            muscleId,
          },
        },
        update: { role: m.role },
        create: {
          exerciseId: ex.id,
          muscleId,
          role: m.role,
        },
      });
    }
  }

  const dedupe = await dedupeGlobalExercises(prisma);

  await prisma.user.upsert({
    where: { id: SYSTEM_AUTHOR_ID },
    update: {
      name: 'Movy Sistema',
      email: SYSTEM_AUTHOR_EMAIL,
      status: 'DISABLED',
      passwordHash: UNUSABLE_PASSWORD_HASH,
    },
    create: {
      id: SYSTEM_AUTHOR_ID,
      name: 'Movy Sistema',
      email: SYSTEM_AUTHOR_EMAIL,
      status: 'DISABLED',
      passwordHash: UNUSABLE_PASSWORD_HASH,
      roles: { create: [{ role: 'PERSONAL' }] },
    },
  });

  await seedSystemTemplate({
    id: SYSTEM_TEMPLATE_FULL_BODY_ID,
    name: 'Iniciante — Full Body',
    workouts: [
      {
        name: 'Treino A',
        position: 1,
        exerciseIds: [
          '10000000-0000-4000-8000-000000000001',
          '10000000-0000-4000-8000-000000000002',
          '10000000-0000-4000-8000-000000000003',
          '10000000-0000-4000-8000-000000000006',
        ],
      },
      {
        name: 'Treino B',
        position: 2,
        exerciseIds: [
          '10000000-0000-4000-8000-000000000004',
          '10000000-0000-4000-8000-000000000005',
          '10000000-0000-4000-8000-000000000001',
          '10000000-0000-4000-8000-000000000006',
        ],
      },
    ],
  });

  await seedSystemTemplate({
    id: SYSTEM_TEMPLATE_HYPERTROPHY_A_ID,
    name: 'Hipertrofia A — Superior',
    workouts: [
      {
        name: 'Treino A',
        position: 1,
        exerciseIds: [
          '10000000-0000-4000-8000-000000000002',
          '10000000-0000-4000-8000-000000000003',
          '10000000-0000-4000-8000-000000000005',
        ],
      },
    ],
  });

  console.log(
    `Seeded ${MUSCLES.length} muscles, ${PILOT_EXERCISES.length} global exercises, and 2 system templates.` +
      (dedupe.merged > 0 ? ` Deduped ${dedupe.merged} duplicate(s) in ${dedupe.groups} group(s).` : ''),
  );
}

async function seedSystemTemplate(input: {
  id: string;
  name: string;
  workouts: Array<{ name: string; position: number; exerciseIds: string[] }>;
}): Promise<void> {
  const existing = await prisma.routine.findUnique({
    where: { id: input.id },
    select: { id: true },
  });
  if (existing) {
    await prisma.workout.deleteMany({ where: { routineId: input.id } });
    await prisma.routine.update({
      where: { id: input.id },
      data: {
        name: input.name,
        status: 'DRAFT',
        kind: 'TEMPLATE',
        isSystem: true,
        authorId: SYSTEM_AUTHOR_ID,
        traineeId: SYSTEM_AUTHOR_ID,
        studioId: null,
        revision: 1,
      },
    });
  } else {
    await prisma.routine.create({
      data: {
        id: input.id,
        authorId: SYSTEM_AUTHOR_ID,
        traineeId: SYSTEM_AUTHOR_ID,
        name: input.name,
        status: 'DRAFT',
        kind: 'TEMPLATE',
        isSystem: true,
        revision: 1,
      },
    });
  }

  for (const workout of input.workouts) {
    const workoutId = randomUUID();
    await prisma.workout.create({
      data: {
        id: workoutId,
        routineId: input.id,
        name: workout.name,
        position: workout.position,
        modality: 'STRENGTH',
      },
    });

    for (let i = 0; i < workout.exerciseIds.length; i += 1) {
      const exerciseId = workout.exerciseIds[i]!;
      const weId = randomUUID();
      await prisma.workoutExercise.create({
        data: {
          id: weId,
          workoutId,
          exerciseId,
          position: i + 1,
          restSeconds: 90,
        },
      });
      await prisma.plannedSet.createMany({
        data: [1, 2, 3].map((position) => ({
          id: randomUUID(),
          workoutExerciseId: weId,
          position,
          type: 'WORK' as const,
          targetReps: 10,
          restSeconds: 90,
        })),
      });
    }
  }
}

main()
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
