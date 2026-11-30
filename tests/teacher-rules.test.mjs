// Teacher-app rules (PR #3): goal, report statuses, messages. Run with: npm run teacher-rules (emulator, demo-silah).
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDocs, setDoc, updateDoc, addDoc, collection, query, where } from 'firebase/firestore';

let env;
const people = {
  sup: { uid: 'u-sup', email: 'sup@test.local', role: 'supervisor' },
  acc: { uid: 'u-acc', email: 'acc@test.local', role: 'accountant' },
  sara: { uid: 'u-sara', email: 'sara@test.local', role: 'teacher', teacherId: 'sara' },
  omar: { uid: 'u-omar', email: 'omar@test.local', role: 'teacher', teacherId: 'omar' },
  mom: { uid: 'u-mom', email: 'mom@test.local', role: 'parent', studentIds: ['yusuf'] },
  dad: { uid: 'u-dad', email: 'dad@test.local', role: 'parent', studentIds: ['adam'] },
};
const as = k => env.authenticatedContext(people[k].uid, { email: people[k].email, email_verified: true }).firestore();
const msg = (k, over = {}) => ({ teacherId: 'sara', from: 'teacher', text: 'السلام عليكم', byName: k, at: Date.now(), read: false, by: people[k].uid, ...over });
const rep = (over = {}) => ({ studentId: 'yusuf', teacherId: 'sara', date: '2026-11-20', month: '2026-11', newMem: 'الملك', status: 'submitted', at: Date.now(), by: 'u-sara', ...over });

before(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-silah', firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 8080 } });
});
after(async () => { await env.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async c => {
    const db = c.firestore();
    for (const p of Object.values(people)) await setDoc(doc(db, 'users', p.uid), { role: p.role, email: p.email, teacherId: p.teacherId || '', studentIds: p.studentIds || [], name: p.uid });
    await setDoc(doc(db, 'students', 'yusuf'), { name: 'يوسف', teacherId: 'sara', goal: '' });
    await setDoc(doc(db, 'students', 'adam'), { name: 'آدم', teacherId: 'omar' });
    await setDoc(doc(db, 'reports', '2026-11-18_yusuf'), rep({ date: '2026-11-18', status: 'approved' }));
    await setDoc(doc(db, 'reports', '2026-11-19_yusuf'), rep({ date: '2026-11-19', status: 'returned', returnReason: 'الفيديو مقطوع' }));
    await setDoc(doc(db, 'messages', 'm-sup'), msg('sup', { from: 'sup', by: 'u-sup' }));
    await setDoc(doc(db, 'messages', 'm-par'), msg('sara', { studentId: 'yusuf' }));
    await setDoc(doc(db, 'messages', 'm-omar'), msg('omar', { teacherId: 'omar', studentId: 'adam', by: 'u-omar' }));
  });
});

/* ---- stage goal ---- */
test('a teacher sets the goal of her own student only, and nothing else on the record', async () => {
  await assertSucceeds(updateDoc(doc(as('sara'), 'students', 'yusuf'), { goal: 'إتمام جزء تبارك', goalAt: 1 }));
  await assertFails(updateDoc(doc(as('sara'), 'students', 'yusuf'), { goal: 'x', teacherId: 'omar' }));
  await assertFails(updateDoc(doc(as('sara'), 'students', 'yusuf'), { name: 'غيره' }));
  await assertFails(updateDoc(doc(as('sara'), 'students', 'adam'), { goal: 'x' }));
  await assertFails(updateDoc(doc(as('mom'), 'students', 'yusuf'), { goal: 'x' }));
});

/* ---- report statuses ---- */
test('a teacher sends a report as submitted and cannot approve it herself', async () => {
  await assertSucceeds(setDoc(doc(as('sara'), 'reports', '2026-11-20_yusuf'), rep()));
  await assertFails(setDoc(doc(as('sara'), 'reports', '2026-11-21_yusuf'), rep({ date: '2026-11-21', status: 'approved' })));
  await assertFails(setDoc(doc(as('sara'), 'reports', '2026-11-21_yusuf'), rep({ date: '2026-11-21', status: 'returned' })));
});
test('the older report form (no status) still works for the teacher', async () => {
  const r = rep(); delete r.status;
  await assertSucceeds(setDoc(doc(as('sara'), 'reports', '2026-11-20_yusuf'), r));
});
test('a returned report can be resent; an approved one is closed for the teacher', async () => {
  await assertSucceeds(setDoc(doc(as('sara'), 'reports', '2026-11-19_yusuf'), rep({ date: '2026-11-19' })));
  await assertFails(setDoc(doc(as('sara'), 'reports', '2026-11-18_yusuf'), rep({ date: '2026-11-18' })));
});
test('the supervisor approves or returns; the accountant cannot', async () => {
  await assertSucceeds(updateDoc(doc(as('sup'), 'reports', '2026-11-19_yusuf'), { status: 'approved' }));
  await assertFails(updateDoc(doc(as('acc'), 'reports', '2026-11-18_yusuf'), { status: 'returned' }));
});

/* ---- messages ---- */
test('teacher: reads her own threads, writes to the supervisor and to her own students\' parents', async () => {
  await assertSucceeds(getDocs(query(collection(as('sara'), 'messages'), where('teacherId', '==', 'sara'))));
  await assertFails(getDocs(query(collection(as('sara'), 'messages'), where('teacherId', '==', 'omar'))));
  await assertSucceeds(addDoc(collection(as('sara'), 'messages'), msg('sara')));
  await assertSucceeds(addDoc(collection(as('sara'), 'messages'), msg('sara', { studentId: 'yusuf' })));
  await assertFails(addDoc(collection(as('sara'), 'messages'), msg('sara', { studentId: 'adam' })));
  await assertFails(addDoc(collection(as('sara'), 'messages'), msg('sara', { from: 'sup' })));
  await assertFails(addDoc(collection(as('sara'), 'messages'), msg('sara', { by: 'u-omar' })));
});
test('parent: reads and writes only their own child\'s thread, addressed to that child\'s teacher', async () => {
  await assertSucceeds(getDocs(query(collection(as('mom'), 'messages'), where('studentId', '==', 'yusuf'))));
  await assertFails(getDocs(query(collection(as('mom'), 'messages'), where('studentId', '==', 'adam'))));
  await assertFails(getDocs(query(collection(as('mom'), 'messages'), where('teacherId', '==', 'sara'))));
  await assertSucceeds(addDoc(collection(as('mom'), 'messages'), msg('mom', { studentId: 'yusuf', from: 'parent' })));
  await assertFails(addDoc(collection(as('mom'), 'messages'), msg('mom', { studentId: 'yusuf', from: 'parent', teacherId: 'omar' })));
  await assertFails(addDoc(collection(as('mom'), 'messages'), msg('mom', { studentId: 'adam', from: 'parent', teacherId: 'omar' })));
  await assertFails(addDoc(collection(as('mom'), 'messages'), msg('mom', { studentId: 'yusuf', from: 'teacher' })));
  await assertFails(addDoc(collection(as('mom'), 'messages'), msg('mom', { from: 'parent' })));   // no studentId = supervisor thread
});
test('the supervisor reads every thread; the accountant reads none', async () => {
  await assertSucceeds(getDocs(collection(as('sup'), 'messages')));
  await assertFails(getDocs(collection(as('acc'), 'messages')));
  await assertSucceeds(addDoc(collection(as('sup'), 'messages'), msg('sup', { from: 'sup', by: 'u-sup' })));
});
test('after sending, only «read» can change, and only by someone in the thread', async () => {
  await assertSucceeds(updateDoc(doc(as('mom'), 'messages', 'm-par'), { read: true }));
  await assertFails(updateDoc(doc(as('mom'), 'messages', 'm-par'), { text: 'غيّرتها' }));
  await assertFails(updateDoc(doc(as('dad'), 'messages', 'm-par'), { read: true }));
  await assertSucceeds(updateDoc(doc(as('sara'), 'messages', 'm-sup'), { read: true }));
  await assertFails(updateDoc(doc(as('sara'), 'messages', 'm-omar'), { read: true }));
  await assertFails(updateDoc(doc(as('sara'), 'messages', 'm-sup'), { text: 'x' }));
});
test('empty or very long messages are refused', async () => {
  await assertFails(addDoc(collection(as('sara'), 'messages'), msg('sara', { text: '' })));
  await assertFails(addDoc(collection(as('sara'), 'messages'), msg('sara', { text: 'ا'.repeat(2001) })));
});
