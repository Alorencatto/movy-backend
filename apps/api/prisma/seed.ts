import { ExerciseType, MuscleRole, PrismaClient } from '@prisma/client';
import { dedupeGlobalExercises } from '../src/exercises/dedupe-global-exercises';
import { titleCaseExerciseName } from '../src/exercises/exercise-name.util';

const prisma = new PrismaClient();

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
  console.log(
    `Seeded ${MUSCLES.length} muscles and ${PILOT_EXERCISES.length} global exercises.` +
      (dedupe.merged > 0 ? ` Deduped ${dedupe.merged} duplicate(s) in ${dedupe.groups} group(s).` : ''),
  );
}

main()
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
