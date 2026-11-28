const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

test('project management persists changes and protects administrator actions', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gds-project-test-'));
  const dbPath = path.join(directory, 'projects.sqlite');
  const password = 'testpass10';
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const base = `http://127.0.0.1:${port}`;
  let server;

  async function start(adminPassword = password) {
    server = spawn(process.execPath, ['server.js'], {
      cwd: __dirname,
      env: { ...process.env, PORT: String(port), GDS_DB_PATH: dbPath, GDS_ADMIN_PASSWORD: adminPassword, GDS_SECURE_COOKIE: '0', BREVO_SMTP_HOST: '', BREVO_SMTP_USER: '', BREVO_SMTP_KEY: '' },
      stdio: 'ignore'
    });
    for (let i = 0; i < 100; i++) {
      if (server.exitCode !== null) throw new Error('Test server exited during startup');
      try {
        const response = await fetch(`${base}/api/projects`);
        if (response.ok) return;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
    throw new Error('Test server did not start');
  }

  async function stop() {
    if (!server || server.exitCode !== null) return;
    await new Promise((resolve) => {
      server.once('exit', resolve);
      server.kill();
    });
  }

  async function json(url, options) {
    const response = await fetch(`${base}${url}`, options);
    return { response, body: await response.json() };
  }

  try {
    await start('shortpass');
    const shortLogin = await json('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'shortpass' })
    });
    assert.equal(shortLogin.response.status, 503);
    await stop();
    const legacy = new DatabaseSync(dbPath);
    legacy.exec('ALTER TABLE projects DROP COLUMN show_on_home; ALTER TABLE projects DROP COLUMN position');
    legacy.close();
    await start();
    const initial = await json('/api/projects');
    assert.equal(initial.body.length, 3);
    assert.deepEqual(initial.body.map((project) => project.title), ['Viva Flora', 'Ramen van een villa', 'Een heldere afwerking']);
    assert.ok(initial.body.every((project) => project.photos.length > 1));
    assert.ok(initial.body.every((project) => project.showOnHome));
    assert.equal((await json('/api/projects?home=1')).body.length, 3);
    assert.equal((await fetch(`${base}/projecten`)).status, 200);
    assert.equal((await fetch(`${base}/projects/1/description.txt`)).status, 404);
    assert.equal((await json('/api/admin/projects')).response.status, 401);

    const login = await json('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password })
    });
    assert.equal(login.response.status, 200);
    const cookie = login.response.headers.get('set-cookie').split(';')[0];
    const headers = { Cookie: cookie, 'X-CSRF-Token': login.body.csrf };
    assert.equal((await json(`/api/admin/projects/${initial.body[0].id}`, { method: 'DELETE', headers: { Cookie: cookie } })).response.status, 403);
    const orderHeaders = { ...headers, 'Content-Type': 'application/json' };
    const initialIds = initial.body.map((project) => project.id);
    const reorderedIds = [initialIds[2], initialIds[0], initialIds[1]];
    const orderRequest = (ids, requestHeaders = orderHeaders) => ({
      method: 'PUT', headers: requestHeaders, body: JSON.stringify({ ids })
    });
    assert.equal((await json('/api/admin/project-order', orderRequest(reorderedIds, { 'Content-Type': 'application/json' }))).response.status, 401);
    assert.equal((await json('/api/admin/project-order', orderRequest([initialIds[0], initialIds[0], initialIds[1]]))).response.status, 400);
    assert.equal((await json('/api/admin/project-order', orderRequest(initialIds.slice(1)))).response.status, 409);
    assert.equal((await json('/api/admin/project-order', orderRequest(reorderedIds))).response.status, 200);
    assert.deepEqual((await json('/api/projects')).body.map((project) => project.id), reorderedIds);
    assert.deepEqual((await json('/api/projects?home=1')).body.map((project) => project.id), reorderedIds);
    const seedProject = initial.body[2];
    const reversedPhotos = [...seedProject.photos].reverse();
    const reorderSeedPhotos = new FormData();
    reorderSeedPhotos.set('title', seedProject.title);
    reorderSeedPhotos.set('label', seedProject.label);
    reorderSeedPhotos.set('description', seedProject.description);
    reorderSeedPhotos.set('photoOrder', JSON.stringify(reversedPhotos));
    assert.equal((await json(`/api/admin/projects/${seedProject.id}`, { method: 'PUT', headers, body: reorderSeedPhotos })).response.status, 200);

    const photo = fs.readFileSync(path.join(__dirname, 'projects', '2', '890102190_122135525259465598_899202428736498021_n.jpg'));
    const invalid = new FormData();
    invalid.set('title', 'Test');
    invalid.set('label', 'TEST');
    invalid.set('description', 'Test project');
    invalid.append('photos', new Blob(['not an image']), 'bad.jpg');
    assert.equal((await json('/api/admin/projects', { method: 'POST', headers, body: invalid })).response.status, 400);

    const create = new FormData();
    create.set('title', '<Test project>');
    create.set('label', 'TEST');
    create.set('description', 'Description');
    create.set('showOnHome', '0');
    create.append('photos', new Blob([photo], { type: 'image/jpeg' }), 'one.jpg');
    create.append('photos', new Blob([photo], { type: 'image/jpeg' }), 'two.jpg');
    const created = await json('/api/admin/projects', { method: 'POST', headers, body: create });
    assert.equal(created.response.status, 201);
    const createdId = created.body.id;
    const createdProject = (await json('/api/projects')).body.find((project) => project.id === createdId);
    assert.equal(createdProject.photos.length, 2);
    assert.equal(createdProject.showOnHome, false);
    assert.ok(!(await json('/api/projects?home=1')).body.some((project) => project.id === createdId));
    assert.equal((await fetch(`${base}/api/project-photos/${createdProject.photos[0]}`)).headers.get('content-type'), 'image/jpeg');

    const visibilityUrl = `/api/admin/projects/${createdId}/home`;
    const patchHeaders = { ...headers, 'Content-Type': 'application/json' };
    const visibilityRequest = (value, requestHeaders = patchHeaders) => ({
      method: 'PATCH', headers: requestHeaders, body: JSON.stringify({ showOnHome: value })
    });
    assert.equal((await json(visibilityUrl, visibilityRequest(true, { 'Content-Type': 'application/json' }))).response.status, 401);
    assert.equal((await json(visibilityUrl, visibilityRequest(true, { Cookie: cookie, 'Content-Type': 'application/json' }))).response.status, 403);
    assert.equal((await json(visibilityUrl, visibilityRequest('true'))).response.status, 400);
    assert.equal((await json('/api/admin/projects/999999/home', visibilityRequest(true))).response.status, 404);
    assert.equal((await json(visibilityUrl, visibilityRequest(true))).response.status, 200);
    assert.ok((await json('/api/projects?home=1')).body.some((project) => project.id === createdId));
    assert.equal((await json(visibilityUrl, visibilityRequest(false))).response.status, 200);
    const afterToggle = (await json('/api/projects')).body.find((project) => project.id === createdId);
    assert.equal(afterToggle.showOnHome, false);
    assert.equal(afterToggle.title, createdProject.title);
    assert.deepEqual(afterToggle.photos, createdProject.photos);

    const reorderPhotos = new FormData();
    reorderPhotos.set('title', '<Test project>');
    reorderPhotos.set('label', 'TEST');
    reorderPhotos.set('description', 'Description');
    reorderPhotos.set('photoOrder', JSON.stringify([...createdProject.photos].reverse()));
    assert.equal((await json(`/api/admin/projects/${createdId}`, { method: 'PUT', headers, body: reorderPhotos })).response.status, 200);
    assert.deepEqual((await json('/api/projects')).body.find((project) => project.id === createdId).photos, [...createdProject.photos].reverse());
    reorderPhotos.set('photoOrder', JSON.stringify([createdProject.photos[0], createdProject.photos[0]]));
    assert.equal((await json(`/api/admin/projects/${createdId}`, { method: 'PUT', headers, body: reorderPhotos })).response.status, 400);
    assert.deepEqual((await json('/api/projects')).body.find((project) => project.id === createdId).photos, [...createdProject.photos].reverse());

    const update = new FormData();
    update.set('title', 'Edited project');
    update.set('label', 'NEW');
    update.set('description', 'Updated description');
    update.set('showOnHome', '1');
    update.set('cover', String(createdProject.photos[1]));
    update.set('removed', JSON.stringify([createdProject.photos[0]]));
    assert.equal((await json(`/api/admin/projects/${createdId}`, { method: 'PUT', headers, body: update })).response.status, 200);
    assert.ok((await json('/api/projects?home=1')).body.some((project) => project.id === createdId));
    assert.equal((await fetch(`${base}/api/project-photos/${createdProject.photos[0]}`)).status, 404);

    const empty = new FormData();
    empty.set('title', 'Edited project');
    empty.set('label', 'NEW');
    empty.set('description', 'Updated description');
    empty.set('removed', JSON.stringify([createdProject.photos[1]]));
    assert.equal((await json(`/api/admin/projects/${createdId}`, { method: 'PUT', headers, body: empty })).response.status, 400);
    const hide = new FormData();
    hide.set('title', 'Edited project');
    hide.set('label', 'NEW');
    hide.set('description', 'Updated description');
    hide.set('showOnHome', '0');
    assert.equal((await json(`/api/admin/projects/${createdId}`, { method: 'PUT', headers, body: hide })).response.status, 200);
    const oldClient = new FormData();
    oldClient.set('title', 'Edited project');
    oldClient.set('label', 'NEW');
    oldClient.set('description', 'Updated description');
    assert.equal((await json(`/api/admin/projects/${createdId}`, { method: 'PUT', headers, body: oldClient })).response.status, 200);
    assert.ok(!(await json('/api/projects?home=1')).body.some((project) => project.id === createdId));
    assert.equal((await json(`/api/admin/projects/${initial.body[0].id}`, { method: 'DELETE', headers })).response.status, 200);
    await stop();
    await start();
    const afterRestart = (await json('/api/projects')).body;
    assert.equal(afterRestart.length, 3);
    assert.deepEqual(afterRestart.map((project) => project.id), [createdId, initialIds[2], initialIds[1]]);
    assert.deepEqual(afterRestart.find((project) => project.id === seedProject.id).photos, reversedPhotos);
    assert.equal(afterRestart.find((project) => project.id === createdId).title, 'Edited project');
    assert.equal(afterRestart.find((project) => project.id === createdId).showOnHome, false);
    assert.ok(!(await json('/api/projects?home=1')).body.some((project) => project.id === createdId));
    assert.deepEqual(afterRestart.find((project) => project.id === createdId).photos, [createdProject.photos[1]]);
    assert.ok(!afterRestart.some((project) => project.id === initial.body[0].id));
    assert.equal((await json('/api/admin/session', { headers: { Cookie: cookie } })).response.status, 401);

    const newLogin = await json('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password })
    });
    const newCookie = newLogin.response.headers.get('set-cookie').split(';')[0];
    assert.equal((await json('/api/admin/logout', {
      method: 'POST',
      headers: { Cookie: newCookie, 'X-CSRF-Token': newLogin.body.csrf }
    })).response.status, 200);
    assert.equal((await json('/api/admin/session', { headers: { Cookie: newCookie } })).response.status, 401);
    for (let i = 0; i < 5; i++) {
      assert.equal((await json('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'wrong-password' })
      })).response.status, 401);
    }
    assert.equal((await json('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password })
    })).response.status, 429);
  } finally {
    await stop();
    if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    fs.rmdirSync(directory);
  }
});
