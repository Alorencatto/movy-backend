// Seed de demonstração para o frontend. Roda só contra API local com AUTH_DISABLED=true.
// Idempotente: pode rodar de novo sem duplicar alunos, exercícios, rotinas, sessões ou métricas.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const BASE = process.env.SEED_API_URL ?? 'http://localhost:4000/v1';
const url = new URL(BASE);
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
  throw new Error('O seed só pode ser executado contra uma API local.');
}
const PASSWORD = 'OpenGymDemo123!';
const TODAY = new Date();

// ---------------------------------------------------------------- utilidades
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function uuidFor(key) {
  const h = createHash('sha1').update(`opengym-demo:${key}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
function hashInt(key) {
  return parseInt(createHash('sha1').update(String(key)).digest('hex').slice(0, 8), 16);
}
const roundKg = (x) => Math.round(x / 2.5) * 2.5;

const stamps = [];
async function gate() {
  for (;;) {
    const now = Date.now();
    while (stamps.length && now - stamps[0] > 60_000) stamps.shift();
    if (stamps.length < 100) {
      stamps.push(now);
      return;
    }
    const wait = 60_000 - (now - stamps[0]) + 150;
    console.log(`  … throttle: aguardando ${Math.ceil(wait / 1000)}s`);
    await sleep(wait);
  }
}

async function request(path, { method = 'GET', body, as } = {}) {
  for (let attempt = 1; ; attempt++) {
    await gate();
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: {
        ...(as ? { 'X-Dev-User-Id': as } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    if (res.status === 429 && attempt <= 4) {
      console.log('  … 429, aguardando 10s');
      await sleep(10_000);
      continue;
    }
    if (!res.ok) {
      const err = new Error(`${method} ${path}: ${res.status} ${JSON.stringify(json)}`);
      err.status = res.status;
      err.body = json;
      throw err;
    }
    return json;
  }
}

async function all(path, as) {
  const items = [];
  let cursor;
  do {
    const qs = new URLSearchParams({ limit: '100', ...(cursor ? { cursor } : {}) });
    const page = await request(`${path}?${qs}`, { as });
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}

function atLocal(date, hours, minutes = 0) {
  const d = new Date(date);
  d.setHours(hours, minutes, 0, 0);
  return d;
}
function isoPlus(start, minutes) {
  return new Date(start.getTime() + minutes * 60_000).toISOString();
}
function isoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ---------------------------------------------------------------- catálogo
const EXERCISES = [
  ['Supino Inclinado com Halteres', 'chest', 'REPS', 'chest', ['shoulders', 'triceps'], 'Escápulas retraídas, desça até a linha do peito e empurre sem travar os cotovelos.'],
  ['Crucifixo na Polia', 'chest', 'REPS', 'chest', ['shoulders'], 'Mantenha leve flexão de cotovelo e abrace o movimento no final.'],
  ['Flexão Diamante', 'chest', 'BODYWEIGHT', 'chest', ['triceps', 'shoulders'], 'Mãos próximas formando um diamante; corpo alinhado do calcanhar à cabeça.'],
  ['Puxada Frontal Aberta', 'back', 'REPS', 'back', ['biceps'], 'Puxe a barra até a parte alta do peito, sem balançar o tronco.'],
  ['Remada Baixa Triângulo', 'back', 'REPS', 'back', ['biceps'], 'Peito aberto, puxe o triângulo até o abdômen e segure 1 segundo.'],
  ['Pulldown com Corda', 'back', 'REPS', 'back', ['biceps'], 'Cotovelos descem junto ao tronco; controle a volta.'],
  ['Agachamento Búlgaro', 'legs', 'REPS', 'quadriceps', ['glutes', 'hamstrings'], 'Pé de trás apoiado, desça controlado até o joelho quase tocar o chão.'],
  ['Leg Press 45°', 'legs', 'REPS', 'quadriceps', ['glutes'], 'Não deixe os joelhos colapsarem para dentro; amplitude confortável.'],
  ['Cadeira Extensora', 'legs', 'REPS', 'quadriceps', [], 'Estenda sem travar o joelho e segure 1 segundo no topo.'],
  ['Mesa Flexora', 'legs', 'REPS', 'hamstrings', [], 'Quadril apoiado, flexione até onde a lombar não saia do apoio.'],
  ['Stiff com Barra', 'legs', 'REPS', 'hamstrings', ['glutes', 'back'], 'Quadril para trás, coluna neutra, barra rente às pernas.'],
  ['Panturrilha em Pé', 'legs', 'REPS', 'calves', [], 'Amplitude total: desça o calcanhar e suba na ponta dos pés.'],
  ['Hip Thrust com Barra', 'glutes', 'REPS', 'glutes', ['hamstrings'], 'Costas apoiadas no banco, empurre o quadril e contraia no topo.'],
  ['Abdução na Máquina', 'glutes', 'REPS', 'glutes', [], 'Tronco levemente inclinado à frente; abra controlado.'],
  ['Desenvolvimento com Halteres', 'shoulders', 'REPS', 'shoulders', ['triceps'], 'Empurre acima da cabeça sem arquear a lombar.'],
  ['Elevação Lateral', 'shoulders', 'REPS', 'shoulders', [], 'Cotovelos levemente flexionados; suba até a linha dos ombros.'],
  ['Face Pull', 'shoulders', 'REPS', 'shoulders', ['back'], 'Puxe a corda em direção ao rosto, abrindo os cotovelos.'],
  ['Rosca Direta com Barra', 'arms', 'REPS', 'biceps', [], 'Cotovelos fixos ao lado do corpo; sem embalo.'],
  ['Rosca Martelo', 'arms', 'REPS', 'biceps', [], 'Pegada neutra, suba controlado e desça em 3 segundos.'],
  ['Tríceps Testa', 'arms', 'REPS', 'triceps', [], 'Cotovelos apontando para o teto, desça até a testa.'],
  ['Tríceps Corda', 'arms', 'REPS', 'triceps', [], 'Abra a corda no final do movimento e controle a volta.'],
  ['Abdominal na Polia', 'core', 'REPS', 'core', [], 'Flexione o tronco levando os cotovelos aos joelhos.'],
  ['Prancha Lateral', 'core', 'TIME', 'core', ['shoulders'], 'Corpo alinhado, quadril alto; respire de forma constante.'],
  ['Esteira - Caminhada Inclinada', 'cardio', 'TIME', 'quadriceps', ['glutes', 'calves'], 'Inclinação 8 a 12%, ritmo constante, sem segurar no apoio.'],
  ['Bike Ergométrica', 'cardio', 'TIME', 'quadriceps', ['glutes'], 'Cadência entre 70 e 90 rpm, respiração controlada.'],
  // exercícios globais já existentes no banco (não recriados; só completam o catálogo local)
  ['Agachamento Livre', 'legs', 'REPS', 'quadriceps', ['glutes'], 'Barra apoiada, desça até a coxa paralela ao chão mantendo a coluna neutra.'],
  ['Supino Reto com Barra', 'chest', 'REPS', 'chest', ['shoulders', 'triceps'], 'Escápulas retraídas, barra na linha do mamilo.'],
  ['Remada Curvada', 'back', 'REPS', 'back', ['biceps'], 'Tronco inclinado, puxe a barra até o abdômen.'],
  ['Levantamento Terra Romeno', 'legs', 'REPS', 'hamstrings', ['glutes', 'back'], 'Quadril para trás, barra próxima às pernas, coluna neutra.'],
  ['Flexão de Braços', 'chest', 'BODYWEIGHT', 'chest', ['triceps', 'shoulders'], 'Corpo alinhado, desça até o peito quase tocar o chão.'],
  ['Prancha Isométrica', 'core', 'TIME', 'core', ['shoulders'], 'Antebraços apoiados, corpo alinhado e abdômen contraído.'],
];
const EX_BY_NAME = new Map(EXERCISES.map((e) => [e[0], e]));

// [nome, reps, carga, séries de trabalho, {warmups, drop, seconds}]
function buildWorkout(items) {
  return {
    exercises: items.map(([name, reps, load, workCount, opts = {}], idx) => {
      const info = EX_BY_NAME.get(name);
      const sets = [];
      let pos = 1;
      if (info[2] === 'TIME') {
        const seconds = opts.seconds ?? 30;
        for (let i = 0; i < (opts.workCount ?? workCount ?? 1); i++) {
          sets.push({ position: pos++, type: 'WORK', targetSeconds: seconds, targetReps: null, targetLoadKg: null });
        }
      } else {
        for (let i = 0; i < (opts.warmups ?? 1); i++) {
          sets.push({ position: pos++, type: 'WARMUP', targetReps: reps + 2, targetLoadKg: load ? roundKg(load * 0.5) : null });
        }
        for (let i = 0; i < (workCount ?? 3); i++) {
          sets.push({ position: pos++, type: 'WORK', targetReps: reps, targetLoadKg: load ?? null });
        }
        if (opts.drop) {
          sets.push({ position: pos++, type: 'DROP', targetReps: reps + 4, targetLoadKg: load ? roundKg(load * 0.7) : null });
        }
      }
      return { exerciseId: null, exerciseName: name, position: idx + 1, restSeconds: opts.rest ?? 90, notes: opts.notes ?? null, plannedSets: sets };
    }),
  };
}

const STUDENTS = [
  {
    key: 'bruno', name: 'Bruno Almeida', email: 'bruno.almeida@demo.opengym.local',
    goal: 'Hipertrofia', days: [1, 3, 5], hour: 18, minute: 30, weeks: 6,
    routines: [{
      name: 'Hipertrofia ABC', activate: true, workouts: [
        { name: 'Treino A - Peito, Ombro e Tríceps', items: [['Supino Inclinado com Halteres', 10, 24, 4], ['Crucifixo na Polia', 12, 15, 3], ['Desenvolvimento com Halteres', 10, 18, 4], ['Elevação Lateral', 15, 8, 3, { rest: 60 }], ['Tríceps Testa', 12, 20, 3], ['Tríceps Corda', 15, 25, 3, { rest: 60 }]] },
        { name: 'Treino B - Costas e Bíceps', items: [['Puxada Frontal Aberta', 10, 55, 4], ['Remada Baixa Triângulo', 10, 50, 4], ['Pulldown com Corda', 12, 25, 3, { rest: 60 }], ['Rosca Direta com Barra', 10, 25, 4], ['Rosca Martelo', 12, 12, 3, { rest: 60 }]] },
        { name: 'Treino C - Pernas', items: [['Agachamento Livre', 8, 80, 4, { warmups: 2, rest: 120 }], ['Leg Press 45°', 10, 180, 4, { rest: 120 }], ['Cadeira Extensora', 12, 55, 3], ['Mesa Flexora', 10, 45, 4], ['Panturrilha em Pé', 15, 60, 4, { rest: 60 }]] },
      ],
    }],
  },
  {
    key: 'juliana', name: 'Juliana Prado', email: 'juliana.prado@demo.opengym.local',
    goal: 'Condicionamento', days: [2, 4, 6], hour: 7, minute: 0, weeks: 5,
    routines: [{
      name: 'Condicionamento 3x', activate: true, workouts: [
        { name: 'Treino A - Full Body', items: [['Agachamento Livre', 12, 30, 3], ['Supino Inclinado com Halteres', 12, 10, 3], ['Puxada Frontal Aberta', 12, 30, 3], ['Hip Thrust com Barra', 12, 40, 3], ['Prancha Lateral', 1, null, 1, { seconds: 30, workCount: 3, rest: 45 }]] },
        { name: 'Treino B - Circuito', items: [['Leg Press 45°', 15, 90, 3, { rest: 60 }], ['Remada Baixa Triângulo', 12, 30, 3, { rest: 60 }], ['Elevação Lateral', 15, 5, 3, { rest: 45 }], ['Abdominal na Polia', 15, 20, 3, { rest: 45 }], ['Bike Ergométrica', 1, null, 1, { seconds: 1200 }]] },
        { name: 'Treino C - Cardio e Core', items: [['Esteira - Caminhada Inclinada', 1, null, 1, { seconds: 1800 }], ['Flexão Diamante', 8, null, 3], ['Face Pull', 15, 15, 3, { rest: 45 }], ['Panturrilha em Pé', 20, 30, 3, { rest: 45 }]] },
      ],
    }],
  },
  {
    key: 'marcos', name: 'Marcos Vinícius Lima', email: 'marcos.lima@demo.opengym.local',
    goal: 'Força', days: [1, 4], hour: 6, minute: 45, weeks: 4,
    routines: [{
      name: 'Força 5x5', activate: true, workouts: [
        { name: 'Treino A - Agachamento e Supino', items: [['Agachamento Livre', 5, 100, 5, { warmups: 2, rest: 180 }], ['Supino Reto com Barra', 5, 80, 5, { warmups: 2, rest: 180 }], ['Remada Curvada', 5, 60, 5, { rest: 120 }], ['Prancha Isométrica', 1, null, 1, { seconds: 60, workCount: 3, rest: 60 }]] },
        { name: 'Treino B - Terra e Desenvolvimento', items: [['Levantamento Terra Romeno', 5, 100, 5, { warmups: 2, rest: 180 }], ['Desenvolvimento com Halteres', 6, 22, 4, { rest: 120 }], ['Puxada Frontal Aberta', 6, 65, 4], ['Abdominal na Polia', 12, 25, 3, { rest: 60 }]] },
      ],
    }],
  },
  {
    key: 'renata', name: 'Renata Souza', email: 'renata.souza@demo.opengym.local',
    goal: 'Glúteos e pernas', days: [2, 5], hour: 19, minute: 0, weeks: 5,
    routines: [{
      name: 'Glúteo e Pernas', activate: true, workouts: [
        { name: 'Treino A - Glúteo', items: [['Hip Thrust com Barra', 10, 70, 4, { rest: 120 }], ['Agachamento Búlgaro', 10, 16, 3], ['Abdução na Máquina', 15, 40, 4, { rest: 60 }], ['Mesa Flexora', 12, 35, 3], ['Panturrilha em Pé', 15, 40, 4, { rest: 60 }]] },
        { name: 'Treino B - Posterior e Quadríceps', items: [['Stiff com Barra', 10, 50, 4], ['Leg Press 45°', 12, 120, 4, { rest: 120 }], ['Cadeira Extensora', 15, 40, 3], ['Hip Thrust com Barra', 12, 60, 3], ['Prancha Lateral', 1, null, 1, { seconds: 40, workCount: 3, rest: 45 }]] },
      ],
    }],
  },
  {
    key: 'felipe', name: 'Felipe Nogueira', email: 'felipe.nogueira@demo.opengym.local',
    goal: 'Adaptação', days: [1, 4], hour: 20, minute: 0, weeks: 3,
    routines: [{
      name: 'Full Body Iniciante', activate: true, workouts: [
        { name: 'Treino A', items: [['Agachamento Livre', 10, 40, 3], ['Supino Reto com Barra', 10, 40, 3], ['Puxada Frontal Aberta', 10, 35, 3], ['Elevação Lateral', 12, 6, 3, { rest: 60 }], ['Prancha Isométrica', 1, null, 1, { seconds: 30, workCount: 3, rest: 45 }]] },
        { name: 'Treino B', items: [['Leg Press 45°', 12, 80, 3], ['Remada Baixa Triângulo', 10, 30, 3], ['Flexão de Braços', 8, null, 3], ['Rosca Direta com Barra', 12, 15, 3, { rest: 60 }], ['Esteira - Caminhada Inclinada', 1, null, 1, { seconds: 900 }]] },
      ],
    }],
  },
  {
    key: 'camila', name: 'Camila Ribeiro', email: 'camila.ribeiro@demo.opengym.local',
    goal: 'Hipertrofia', days: [1, 3, 5], hour: 18, minute: 0, weeks: 0,
    routines: [],
  },
];

// ---------------------------------------------------------------- rotinas de modelo
const SELF_ROUTINES = [
  {
    name: 'Push Pull Legs (meu treino)', workouts: [
      { name: 'Push', items: [['Supino Inclinado com Halteres', 8, 26, 4], ['Desenvolvimento com Halteres', 10, 20, 3], ['Elevação Lateral', 15, 10, 3], ['Tríceps Corda', 12, 30, 3]] },
      { name: 'Pull', items: [['Puxada Frontal Aberta', 8, 60, 4], ['Remada Baixa Triângulo', 10, 55, 3], ['Rosca Direta com Barra', 10, 30, 3], ['Face Pull', 15, 20, 3]] },
      { name: 'Legs', items: [['Agachamento Livre', 8, 90, 4], ['Leg Press 45°', 10, 200, 3], ['Mesa Flexora', 10, 50, 3], ['Panturrilha em Pé', 15, 70, 4]] },
    ],
  },
  {
    name: 'Full Body 2x (meu treino)', workouts: [
      { name: 'Full Body A', items: [['Agachamento Livre', 10, 70, 3], ['Supino Reto com Barra', 10, 60, 3], ['Remada Curvada', 10, 50, 3], ['Abdominal na Polia', 15, 25, 3]] },
      { name: 'Full Body B', items: [['Levantamento Terra Romeno', 10, 70, 3], ['Desenvolvimento com Halteres', 10, 18, 3], ['Puxada Frontal Aberta', 10, 55, 3], ['Prancha Lateral', 1, null, 1, { seconds: 40, workCount: 3 }]] },
    ],
  },
];

const CHATS = {
  bruno: [
    ['trainer', 'Bruno, tudo bem? Vi que você mandou bem no treino A essa semana. Como tá a recuperação do peito?'],
    ['student', 'Tranquilo, Leo! Só um pouco de dor no ombro no supino inclinado.'],
    ['trainer', 'Normal no começo. Na próxima baixa pra 22 kg e capricha na execução. Se continuar, me avisa.'],
    ['student', 'Fechado, valeu!'],
  ],
  juliana: [
    ['student', 'Leo, posso trocar a esteira pela bike? Tô com o joelho sensível.'],
    ['trainer', 'Pode sim, mantém 25 min na bike em ritmo moderado. Se doer, para.'],
    ['student', 'Perfeito, obrigada!'],
  ],
  marcos: [
    ['trainer', 'Marcos, o agachamento tá em 100 kg com boa técnica. Vamos subir pra 105 na semana que vem?'],
    ['student', 'Bora! Me senti bem no último treino.'],
  ],
  renata: [
    ['student', 'Oi Leo! Consegui fazer o hip thrust com 70 kg hoje 😄'],
    ['trainer', 'Isso, Renata! Evolução boa. Mantém a progressão de 2,5 kg por semana.'],
    ['student', 'Combinado!'],
  ],
  felipe: [
    ['trainer', 'Felipe, como foi o primeiro full body?'],
    ['student', 'Puxado, mas gostei! As pernas ficaram doloridas dois dias.'],
  ],
  camila: [
    ['trainer', 'Camila, montei um ABC novo pra você. Quando puder, dá uma olhada no rascunho e me diz se os dias funcionam.'],
    ['student', 'Vou ver hoje à noite e te falo!'],
  ],
};
const READ_THREADS = new Set(['juliana', 'felipe']);

// ---------------------------------------------------------------- seed
async function main() {
  const summary = { students: [], exercisesCreated: 0, routines: [], sessions: 0, metrics: 0, threads: 0, shareLink: null };

  const personal = await request('/me');
  if (!personal.roles.includes('PERSONAL')) {
    throw new Error('O usuário dev não tem papel PERSONAL. Confira AUTH_DISABLED/DEV_USER_ID.');
  }
  console.log(`Personal: ${personal.name} <${personal.email}> (${personal.id})`);

  // 1. Músculos
  const muscles = await all('/muscles');
  const muscleId = new Map(muscles.map((m) => [m.slug, m.id]));

  // 2. Alunos + vínculo
  const linked = new Map((await all('/students')).map((s) => [s.studentId, s]));
  for (const s of STUDENTS) {
    let student = null;
    try {
      const reg = await request('/auth/register', {
        method: 'POST',
        body: { name: s.name, email: s.email, password: PASSWORD, roles: ['TRAINEE'] },
      });
      student = reg.user;
    } catch (err) {
      if (err.status !== 409) throw err;
      const login = await request('/auth/login', { method: 'POST', body: { email: s.email, password: PASSWORD } });
      student = login.user;
    }
    s.id = student.id;
    if (!linked.has(student.id)) {
      const invite = await request('/invitations', { method: 'POST', body: { expiresInHours: 168, email: s.email } });
      await request('/invitations/accept', { method: 'POST', body: { token: invite.token }, as: student.id });
      console.log(`+ vínculo com ${s.name}`);
    }
    summary.students.push({ name: s.name, email: s.email, id: student.id });
  }

  // 3. Exercícios privados
  const existingExercises = await all('/exercises');
  const exerciseId = new Map(existingExercises.map((e) => [e.name, e.id]));
  for (const [name, category, type, primary, secondary, instructions] of EXERCISES) {
    if (exerciseId.has(name)) continue;
    const created = await request('/exercises', {
      method: 'POST',
      body: {
        name,
        category,
        exerciseType: type,
        instructions,
        muscles: [
          ...(muscleId.get(primary) ? [{ muscleId: muscleId.get(primary), role: 'PRIMARY' }] : []),
          ...secondary.filter((m) => muscleId.get(m)).map((m) => ({ muscleId: muscleId.get(m), role: 'SECONDARY' })),
        ],
      },
    });
    exerciseId.set(name, created.id);
    summary.exercisesCreated++;
  }
  console.log(`Exercícios disponíveis: ${exerciseId.size} (novos: ${summary.exercisesCreated})`);

  const payloadWorkouts = (workouts) =>
    workouts.map((w, wi) => {
      const built = buildWorkout(w.items);
      return {
        name: w.name,
        position: wi + 1,
        exercises: built.exercises.map(({ exerciseName, ...ex }) => ({ ...ex, exerciseId: exerciseId.get(exerciseName) })),
      };
    });

  // 4. Rotinas dos alunos
  const routineByStudent = new Map();
  for (const s of STUDENTS) {
    const list = await all(`/students/${s.id}/routines`);
    for (const def of s.routines) {
      let routine = list.find((r) => r.name === def.name);
      if (!routine) {
        routine = await request(`/students/${s.id}/routines`, {
          method: 'POST',
          body: { name: def.name, workouts: payloadWorkouts(def.workouts) },
        });
        console.log(`+ rotina "${def.name}" para ${s.name}`);
      }
      if (def.activate && routine.status !== 'ACTIVE') {
        routine = await request(`/routines/${routine.id}/activate`, { method: 'POST' });
      }
      routine = await request(`/routines/${routine.id}`);
      routineByStudent.set(`${s.key}:${def.name}`, routine);
      summary.routines.push({ student: s.name, name: routine.name, status: routine.status, revision: routine.revision, id: routine.id });
    }
  }

  // 5. Rotinas de modelo (self) + templates
  const selfList = await all('/me/routines');
  for (const def of SELF_ROUTINES) {
    let routine = selfList.find((r) => r.name === def.name);
    if (!routine) {
      routine = await request('/me/routines', { method: 'POST', body: { name: def.name, workouts: payloadWorkouts(def.workouts) } });
      console.log(`+ rotina própria "${def.name}"`);
    }
    def.id = routine.id;
  }
  const templates = await all('/me/routine-templates');
  const templateDefs = [
    { name: 'Template Push Pull Legs', from: SELF_ROUTINES[0] },
    { name: 'Template Full Body 2x', from: SELF_ROUTINES[1] },
  ];
  for (const t of templateDefs) {
    if (templates.some((x) => x.name === t.name)) continue;
    await request(`/routines/${t.from.id}/copy`, { method: 'POST', body: { asTemplate: true, name: t.name } });
    console.log(`+ template "${t.name}"`);
  }

  // 6. Rascunho da Camila vindo do template
  const camila = STUDENTS.find((s) => s.key === 'camila');
  const camilaRoutines = await all(`/students/${camila.id}/routines`);
  if (!camilaRoutines.length) {
    const tplList = await all('/me/routine-templates');
    const ppl = tplList.find((t) => t.name === 'Template Push Pull Legs');
    if (ppl) {
      const draft = await request(`/routine-templates/${ppl.id}/apply`, {
        method: 'POST',
        body: { traineeId: camila.id, name: 'Hipertrofia ABC' },
      });
      console.log(`+ rascunho da Camila a partir do template (${draft.id})`);
      summary.routines.push({ student: camila.name, name: draft.name, status: draft.status, revision: draft.revision, id: draft.id });
    }
  }

  // 7. Sessões de treino
  for (const s of STUDENTS) {
    const def = s.routines.find((r) => r.activate);
    if (!def) continue;
    const routine = routineByStudent.get(`${s.key}:${def.name}`);
    if (!routine) continue;

    const existing = new Set((await all('/me/workout-sessions', s.id)).map((x) => x.id));
    const today = new Date(TODAY);
    const dow = today.getDay();
    const monday = new Date(today);
    monday.setDate(today.getDate() - ((dow + 6) % 7));
    monday.setHours(0, 0, 0, 0);

    for (let week = s.weeks - 1; week >= 0; week--) {
      for (let di = 0; di < s.days.length; di++) {
        const weekday = s.days[di];
        const workout = routine.workouts[di % routine.workouts.length];
        const date = new Date(monday);
        date.setDate(monday.getDate() + ((weekday + 6) % 7) - week * 7);
        if (date >= today) continue;
        const key = `${s.id}:${workout.id}:${isoDate(date)}`;
        if (hashInt(key) % 12 === 0) continue; // falta ocasional

        const sessionId = uuidFor(key);
        if (existing.has(sessionId)) continue;

        const start = atLocal(date, s.hour, s.minute);
        const weekIndex = s.weeks - 1 - week;
        const factor = 1 + 0.025 * weekIndex;

        const exercises = workout.exercises.map((we, exIdx) => {
          const sets = [];
          let pos = 1;
          for (const ps of we.plannedSets) {
            const jitter = ((hashInt(`${key}:${ps.id}:${pos}`) % 5) - 2) * 0.5;
            const base = ps.targetLoadKg ?? 0;
            const load = ps.type === 'WARMUP' ? roundKg(base * 0.5) : ps.type === 'DROP' ? roundKg(base * 0.7) : roundKg(base * factor + jitter);
            const reps =
              ps.targetReps === null || ps.targetReps === undefined
                ? null
                : Math.max(1, ps.targetReps + ((hashInt(`${key}:${ps.id}:r`) % 3) - 1));
            sets.push({
              id: uuidFor(`${sessionId}:${we.id}:${pos}`),
              position: pos,
              type: ps.type,
              reps,
              loadKg: base ? Math.max(0, load) : null,
              durationSeconds: ps.targetSeconds ?? null,
              completedAt: isoPlus(start, 4 + exIdx * 8 + pos * 2),
              notes: ps.type === 'DROP' ? 'Drop set até a falha técnica' : null,
            });
            pos++;
          }
          return {
            id: uuidFor(`${sessionId}:${we.id}`),
            exerciseId: we.exerciseId,
            nameSnapshot: we.exercise.name,
            position: we.position,
            sets,
          };
        });

        const duration = 45 + (hashInt(`${key}:dur`) % 25);
        const feedbackOptions = [
          'Treino concluído, cargas subindo bem.',
          'Boa sessão, dormi bem e a energia estava alta.',
          'Senti o ombro no final, mas consegui completar.',
          'Treino pesado hoje, pernas cansadas.',
          null,
        ];
        const feedback = feedbackOptions[hashInt(`${key}:fb`) % feedbackOptions.length];

        await request('/me/workout-sessions', {
          method: 'POST',
          as: s.id,
          body: {
            id: sessionId,
            workoutId: workout.id,
            routineRevision: routine.revision,
            workoutNameSnapshot: workout.name,
            startedAt: start.toISOString(),
            finishedAt: new Date(start.getTime() + duration * 60_000).toISOString(),
            feedback,
            exercises,
          },
        });
        summary.sessions++;
        if (summary.sessions % 10 === 0) console.log(`  … ${summary.sessions} sessões criadas`);
      }
    }
    console.log(`Sessões de ${s.name}: ok`);
  }

  // 8. Juliana: nova revisão (para testar planUpdateAvailable nas sessões antigas)
  const juliana = STUDENTS.find((s) => s.key === 'juliana');
  let julianaRoutine = routineByStudent.get(`${juliana.key}:Condicionamento 3x`);
  if (julianaRoutine && julianaRoutine.revision === 1) {
    const bumped = await request(`/routines/${julianaRoutine.id}`, {
      method: 'PUT',
      body: {
        baseRevision: julianaRoutine.revision,
        name: julianaRoutine.name,
        workouts: julianaRoutine.workouts.map((w) => ({
          id: w.id,
          name: w.name,
          position: w.position,
          exercises: w.exercises.map((we) => ({
            id: we.id,
            exerciseId: we.exerciseId,
            position: we.position,
            restSeconds: we.restSeconds,
            notes: we.notes,
            plannedSets: we.plannedSets.map((ps) => ({
              id: ps.id,
              position: ps.position,
              type: ps.type,
              targetReps: ps.targetReps,
              targetSeconds: ps.targetSeconds,
              targetLoadKg: ps.targetLoadKg === null ? null : roundKg(ps.targetLoadKg * 1.05),
            })),
          })),
        })),
      },
    });
    console.log(`Juliana: rotina em revisão ${bumped.revision}`);
    summary.routines.push({ student: juliana.name, name: bumped.name, status: bumped.status, revision: bumped.revision, id: bumped.id });
    julianaRoutine = bumped;
  }

  // 9. Métricas de saúde
  for (const s of STUDENTS) {
    const samples = [];
    for (let d = 29; d >= 0; d--) {
      const day = new Date(TODAY);
      day.setDate(TODAY.getDate() - d);
      const dk = `${s.id}:${isoDate(day)}`;
      const resting = atLocal(day, 7, 10);
      samples.push({ id: uuidFor(`${dk}:hr`), type: 'HEART_RATE', recordedAt: resting.toISOString(), value: 58 + (hashInt(`${dk}:hrv`) % 15), unit: 'bpm', source: 'APPLE_WATCH' });
      const end = atLocal(day, 23, 0);
      samples.push({ id: uuidFor(`${dk}:steps`), type: 'STEPS', recordedAt: end.toISOString(), value: 3500 + (hashInt(`${dk}:st`) % 9000), unit: 'count', source: 'APPLE_HEALTH' });
      samples.push({ id: uuidFor(`${dk}:energy`), type: 'ACTIVE_ENERGY', recordedAt: end.toISOString(), value: 220 + (hashInt(`${dk}:en`) % 480), unit: 'kcal', source: 'APPLE_WATCH' });
    }
    // FC durante os treinos
    const sessions = await all('/me/workout-sessions', s.id);
    for (const sess of sessions.slice(0, 20)) {
      for (let i = 0; i < 3; i++) {
        const t = new Date(new Date(sess.startedAt).getTime() + i * 15 * 60_000);
        samples.push({
          id: uuidFor(`${sess.id}:whr:${i}`),
          type: 'WORKOUT_HEART_RATE',
          recordedAt: t.toISOString(),
          value: 118 + (hashInt(`${sess.id}:whr:${i}`) % 45),
          unit: 'bpm',
          source: 'APPLE_WATCH',
          sessionId: sess.id,
        });
      }
    }
    for (let i = 0; i < samples.length; i += 150) {
      const chunk = samples.slice(i, i + 150);
      await request('/me/health-metrics/batch', { method: 'POST', as: s.id, body: { samples: chunk } });
      summary.metrics += chunk.length;
    }
  }
  console.log(`Métricas de saúde enviadas: ${summary.metrics}`);

  // 10. Chat
  for (const s of STUDENTS) {
    const thread = await request(`/students/${s.id}/chat/thread`, { method: 'POST' });
    const existing = await all(`/chat/threads/${thread.id}/messages`);
    if (existing.length === 0) {
      for (const [from, body] of CHATS[s.key] ?? []) {
        await request(`/chat/threads/${thread.id}/messages`, {
          method: 'POST',
          body: { body },
          ...(from === 'student' ? { as: s.id } : {}),
        });
      }
    }
    if (READ_THREADS.has(s.key)) {
      await request(`/chat/threads/${thread.id}/read`, { method: 'POST' });
    }
    summary.threads++;
  }
  console.log(`Conversas: ${summary.threads}`);

  // 11. Link público de compartilhamento (Bruno)
  const brunoRoutine = routineByStudent.get('bruno:Hipertrofia ABC');
  if (brunoRoutine) {
    let hasLink = false;
    try {
      const { PrismaClient } = loadPrisma();
      const prisma = new PrismaClient();
      const count = await prisma.shareLink.count({ where: { routineId: brunoRoutine.id, revokedAt: null } });
      hasLink = count > 0;
      await prisma.$disconnect();
    } catch (err) {
      console.log(`  … não consegui checar share links no banco (${err.message}); vou criar um novo.`);
    }
    if (!hasLink) {
      const link = await request(`/routines/${brunoRoutine.id}/share-links`, { method: 'POST', body: { expiresInHours: 720 } });
      summary.shareLink = link.token ?? link;
      console.log(`+ link público do Bruno: ${JSON.stringify(link)}`);
    }
  }

  console.log('\n=== RESUMO ===');
  console.log(JSON.stringify(summary, null, 2));
}

function loadPrisma() {
  const requireFromApi = createRequire(new URL('../apps/api/package.json', import.meta.url));
  // carrega DATABASE_URL do .env do monorepo, se ainda não estiver no ambiente
  if (!process.env.DATABASE_URL) {
    try {
      const env = readFileSync(new URL('../.env', import.meta.url), 'utf8');
      for (const line of env.split('\n')) {
        const m = line.match(/^\s*DATABASE_URL\s*=\s*(.+)\s*$/);
        if (m) process.env.DATABASE_URL = m[1].replace(/^["']|["']$/g, '');
      }
    } catch {
      /* segue sem */
    }
  }
  return requireFromApi('@prisma/client');
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
