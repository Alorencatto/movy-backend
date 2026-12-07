// Development fixtures created through the public API. Run against a local API only.
const base = process.env.SEED_API_URL ?? 'http://localhost:3000/v1';
const url = new URL(base);
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
  throw new Error('O seed só pode ser executado contra uma API local.');
}
const password = 'OpenGymSeed123!';
const exerciseId = '10000000-0000-4000-8000-000000000001';

async function request(path, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${JSON.stringify(result)}`);
  return result;
}
async function account(name, email, role) {
  try {
    return await request('/auth/login', { method: 'POST', body: { email, password } });
  } catch (error) {
    if (!error.message.includes(': 401 ')) throw error;
    return request('/auth/register', { method: 'POST', body: { name, email, password, roles: [role] } });
  }
}
async function all(path, token) {
  const items = [];
  let cursor;
  do {
    const query = new URLSearchParams({ limit: '100', ...(cursor ? { cursor } : {}) });
    const page = await request(`${path}?${query}`, { token });
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}
async function main() {
  const personal = await account('Personal Seed', 'personal.seed@opengym.local', 'PERSONAL');
  const student = await account('Aluno Seed', 'aluno.seed@opengym.local', 'TRAINEE');
  const token = personal.accessToken;
  let link = (await all('/students', token)).find((item) => item.studentId === student.user.id);
  if (!link) {
    const invitation = await request('/invitations', { method: 'POST', token, body: { expiresInHours: 48 } });
    await request('/invitations/accept', { method: 'POST', token: student.accessToken, body: { token: invitation.token } });
    link = (await all('/students', token)).find((item) => item.studentId === student.user.id);
  }
  const exercises = await all('/exercises', token);
  if (!exercises.some((exercise) => exercise.id === exerciseId)) {
    throw new Error('Exercício inicial não encontrado. Execute pnpm prisma:seed primeiro.');
  }
  let routine = (await all(`/students/${student.user.id}/routines`, token)).find((item) => item.name === 'Treino Seed Open Gym');
  if (!routine) {
    routine = await request(`/students/${student.user.id}/routines`, { method: 'POST', token, body: {
      name: 'Treino Seed Open Gym', workouts: [{ name: 'Treino A', position: 1, exercises: [{ exerciseId, position: 1, restSeconds: 90, plannedSets: [{ position: 1, type: 'WORK', targetReps: 10, targetLoadKg: 40 }] }] }],
    } });
  }
  if (routine.status !== 'ACTIVE') await request(`/routines/${routine.id}/activate`, { method: 'POST', token });
  const detail = await request(`/routines/${routine.id}`, { token });
  if (!link || !detail.workouts?.[0]) throw new Error('Vínculo ou treino de exemplo não encontrado.');
  console.log(JSON.stringify({ personal_id: personal.user.id, student_id: student.user.id, link_id: link.linkId, exercise_id: exerciseId, routine_id: detail.id, workout_id: detail.workouts[0].id }, null, 2));
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
