import assert from 'node:assert/strict';
import PDFDocument from 'pdfkit';

const BASE_URL = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';

async function createSamplePdfBuffer(title: string, bodyText: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fontSize(18).text(title);
    doc.moveDown();
    doc.fontSize(11).text(bodyText);
    doc.end();
  });
}

async function request(path: string, init: RequestInit = {}, token?: string) {
  const headers = new Headers(init.headers);
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(`${BASE_URL}${path}`, { ...init, headers });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, json: json as Record<string, any> };
}

async function runTests() {
  console.log(`Running Hyundai Automotive AI Assistant integration tests against ${BASE_URL}...`);

  // 1. Health check
  const health = await request('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.json.ok, true);
  console.log('✓ Health check passed');

  // 2. Protected routes block unauthenticated callers
  const unauthDocs = await request('/api/documents');
  assert.equal(unauthDocs.status, 401);
  const unauthChat = await request('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'Hello' }),
  });
  assert.equal(unauthChat.status, 401);
  console.log('✓ Protected routes block unauthenticated requests (401)');

  // 3. User registration & invalid login handling
  const testEmail = `test_${Date.now()}@hyundai-qa.local`;
  const testPassword = 'SecurePassword123!';
  const reg = await request('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fullName: 'Test Consultant', email: testEmail, password: testPassword }),
  });
  assert.equal(reg.status, 201);
  assert.ok(reg.json.token, 'JWT token should be returned on registration');
  const token = reg.json.token as string;
  console.log('✓ User registration succeeded and returned JWT');

  const badLogin = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: testEmail, password: 'WrongPassword!' }),
  });
  assert.equal(badLogin.status, 401);
  console.log('✓ Invalid login rejected (401)');

  const goodLogin = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: testEmail, password: testPassword }),
  });
  assert.equal(goodLogin.status, 200);
  assert.ok(goodLogin.json.token);
  console.log('✓ Valid login succeeded');

  // 4. Verify baseline brochures provisioned and indexed
  const docsRes = await request('/api/documents', {}, token);
  assert.equal(docsRes.status, 200);
  const models = (docsRes.json.documents as Array<any>).map((d) => d.vehicle_model);
  for (const requiredModel of ['Alcazar', 'Creta', 'i20', 'Aura']) {
    assert.ok(models.includes(requiredModel), `Expected baseline model ${requiredModel}`);
  }
  console.log('✓ All 4 baseline brochures (Alcazar, Creta, i20, Aura) indexed');

  // 5. Reject non-PDF upload & corrupted PDF
  const badForm = new FormData();
  badForm.append('vehicleModel', 'Verna');
  badForm.append('brochure', new Blob(['not a pdf'], { type: 'text/plain' }), 'fake.txt');
  const badUpload = await request('/api/documents/upload', { method: 'POST', body: badForm }, token);
  assert.equal(badUpload.status, 400);
  console.log('✓ Non-PDF upload rejected (400)');

  // 6. Upload a real custom PDF brochure (Hyundai Verna), test duplicate rejection, chunks, reprocess, and delete
  const vernaPdf = await createSamplePdfBuffer(
    'Hyundai VERNA Official Test Brochure',
    'The Hyundai Verna features a 1.5L Turbo GDi Petrol engine producing 160 PS and 253 Nm torque paired with 6MT or 7DCT, 6 airbags standard, ADAS Level 2, and a 528 liter boot.'
  );
  const uploadForm = new FormData();
  uploadForm.append('vehicleModel', 'Verna');
  uploadForm.append('brochure', new Blob([new Uint8Array(vernaPdf)], { type: 'application/pdf' }), 'Hyundai_Verna_Test.pdf');

  const uploadRes = await request('/api/documents/upload', { method: 'POST', body: uploadForm }, token);
  assert.equal(uploadRes.status, 201);
  const vernaDocId = uploadRes.json.document.id as number;
  console.log(`✓ Uploaded custom PDF brochure (id=${vernaDocId})`);

  // Duplicate upload rejected with 409
  const dupForm = new FormData();
  dupForm.append('vehicleModel', 'Verna');
  dupForm.append('brochure', new Blob([new Uint8Array(vernaPdf)], { type: 'application/pdf' }), 'Hyundai_Verna_Test.pdf');
  const dupRes = await request('/api/documents/upload', { method: 'POST', body: dupForm }, token);
  assert.equal(dupRes.status, 409);
  console.log('✓ Duplicate PDF upload rejected (409)');

  // Poll until indexed
  let status = 'processing';
  for (let i = 0; i < 15; i++) {
    await new Promise((r) => setTimeout(r, 400));
    const single = await request(`/api/documents/${vernaDocId}`, {}, token);
    status = single.json.document.status;
    if (status === 'indexed' || status === 'failed') break;
  }
  assert.equal(status, 'indexed', 'Uploaded Verna PDF should reach indexed status');

  const chunksBefore = await request(`/api/documents/${vernaDocId}/chunks`, {}, token);
  assert.ok(chunksBefore.json.chunks.length > 0, 'Chunks should be extracted');

  // Reprocess and verify no duplicate chunks created
  const reprocessRes = await request(`/api/documents/${vernaDocId}/reprocess`, { method: 'POST' }, token);
  assert.equal(reprocessRes.status, 200);
  await new Promise((r) => setTimeout(r, 1200));
  const chunksAfter = await request(`/api/documents/${vernaDocId}/chunks`, {}, token);
  assert.equal(
    chunksAfter.json.chunks.length,
    chunksBefore.json.chunks.length,
    'Reprocessing should not duplicate chunks'
  );
  console.log('✓ PDF indexing and duplicate-free reprocessing verified');

  // 7. Test RAG consultant queries (Alcazar vs Creta + Unsupported spec)
  const cmpRes = await request(
    '/api/chat',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Compare Hyundai Alcazar and Creta with a table.' }),
    },
    token
  );
  assert.equal(cmpRes.status, 200, `Chat failed: ${JSON.stringify(cmpRes.json)}`);
  const cmpAnswer = cmpRes.json.assistantMessage.content as string;
  assert.ok(cmpAnswer.includes('Alcazar') && cmpAnswer.includes('Creta'), 'Comparison should mention both models');
  assert.ok(cmpRes.json.assistantMessage.sources.length >= 2, 'Should cite both Alcazar and Creta brochures');
  const convId = cmpRes.json.conversation.id as number;
  console.log('✓ Alcazar vs Creta RAG comparison + citations verified');

  const unsupportedRes = await request(
    '/api/chat',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: convId,
        message: 'What is the battery kWh capacity and WLTP range of the Hyundai Ioniq 6?',
      }),
    },
    token
  );
  assert.equal(unsupportedRes.status, 200, `Unsupported chat failed: ${JSON.stringify(unsupportedRes.json)}`);
  const unsupportedText = unsupportedRes.json.assistantMessage.content as string;
  assert.ok(
    unsupportedText.includes('I could not find sufficient information about this specification in the uploaded Hyundai brochures'),
    'Unsupported question must state the required fallback message'
  );
  console.log('✓ Unsupported specification guardrail verified');

  // 8. Account settings update & delete uploaded document
  const profileRes = await request(
    '/api/auth/profile',
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fullName: 'Updated Consultant' }),
    },
    token
  );
  assert.equal(profileRes.status, 200);
  assert.equal(profileRes.json.user.fullName, 'Updated Consultant');

  const delDoc = await request(`/api/documents/${vernaDocId}`, { method: 'DELETE' }, token);
  assert.equal(delDoc.status, 200);
  const delConv = await request(`/api/conversations/${convId}`, { method: 'DELETE' }, token);
  assert.equal(delConv.status, 200);
  console.log('✓ Account update, document deletion, and conversation deletion verified');

  console.log('\nAll integration tests passed!');
}

runTests().catch((err) => {
  console.error('Integration test failed:', err);
  process.exit(1);
});
