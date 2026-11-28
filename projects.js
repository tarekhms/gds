const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const multer = require('multer');

const maxPhotos = 20;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 10, fields: 10 }
}).array('photos', 10);

function imageType(buffer) {
  if (buffer.length >= 3 && buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

function setupProjects(app) {
  const dbPath = path.resolve(process.env.GDS_DB_PATH || path.join(__dirname, '..', 'gds-data', 'projects.sqlite'));
  fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      label TEXT NOT NULL,
      description TEXT NOT NULL,
      show_on_home INTEGER NOT NULL DEFAULT 1,
      position INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS project_photos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      content_type TEXT NOT NULL,
      data BLOB NOT NULL
    );
  `);
  if (!db.prepare('PRAGMA table_info(projects)').all().some((column) => column.name === 'show_on_home')) {
    db.exec('ALTER TABLE projects ADD COLUMN show_on_home INTEGER NOT NULL DEFAULT 1');
  }
  if (!db.prepare('PRAGMA table_info(projects)').all().some((column) => column.name === 'position')) {
    db.exec('BEGIN');
    try {
      db.exec('ALTER TABLE projects ADD COLUMN position INTEGER NOT NULL DEFAULT 0');
      db.exec('UPDATE projects SET position = -id');
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  if (!db.prepare('SELECT value FROM settings WHERE key = ?').get('seeded')) {
    const examples = [
      ['Viva Flora', 'ZAKELIJK', 'Opnieuw aan de slag bij Viva Flora voor verzorgde ramen en een frisse uitstraling.', 'projects/2/890102190_122135525259465598_899202428736498021_n.jpg'],
      ['Ramen van een villa', 'SAMENWERKING', 'Ramenreiniging in een villa, in opdracht van DL Verhuizingen en Opruimingen.', 'projects/3/862805928_122131791219465598_2262926324584138178_n.jpg'],
      ['Een heldere afwerking', 'NA RENOVATIE', 'Ramen, grote glaspartijen en raamkozijnen kregen aandacht na een renovatie.', 'projects/1/911069251_122138161227465598_5740950300926823695_n.jpg']
    ];
    db.exec('BEGIN');
    try {
      for (const [title, label, description, coverFile] of examples.reverse()) {
        const directory = path.dirname(coverFile);
        const coverName = path.basename(coverFile);
        const files = [coverName, ...fs.readdirSync(path.join(__dirname, directory))
          .filter((name) => name !== coverName && /^\d+_\d+_\d+_n\.jpg$/.test(name))
          .sort()];
        const project = db.prepare('INSERT INTO projects (title, label, description) VALUES (?, ?, ?)').run(title, label, description);
        const insertPhoto = db.prepare('INSERT INTO project_photos (project_id, position, content_type, data) VALUES (?, ?, ?, ?)');
        files.forEach((name, position) => {
          const file = path.join(directory, name);
          const data = fs.readFileSync(path.join(__dirname, file));
          const type = imageType(data);
          if (!type) throw new Error(`Invalid seed image: ${file}`);
          insertPhoto.run(project.lastInsertRowid, position, type, data);
        });
      }
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('seeded', '1');
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  const sessions = new Map();
  const attempts = new Map();
  const sessionLifetime = 8 * 60 * 60 * 1000;
  const loginWindow = 15 * 60 * 1000;
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [token, session] of sessions) if (session.expires <= now) sessions.delete(token);
    for (const [ip, attempt] of attempts) if (attempt.started + loginWindow <= now) attempts.delete(ip);
  }, loginWindow);
  cleanup.unref();

  function projectList(homeOnly = false) {
    const query = homeOnly
      ? 'SELECT id, title, label, description, show_on_home FROM projects WHERE show_on_home = 1 ORDER BY position, id DESC'
      : 'SELECT id, title, label, description, show_on_home FROM projects ORDER BY position, id DESC';
    const projects = db.prepare(query).all();
    const photos = db.prepare('SELECT id FROM project_photos WHERE project_id = ? ORDER BY position, id');
    return projects.map(({ show_on_home, ...project }) => ({
      ...project, showOnHome: show_on_home === 1, photos: photos.all(project.id).map((photo) => photo.id)
    }));
  }

  function sessionFor(req) {
    const match = /(?:^|;\s*)gds_admin=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '');
    const session = match && sessions.get(match[1]);
    if (!session) return null;
    if (session.expires <= Date.now()) {
      sessions.delete(match[1]);
      return null;
    }
    return session;
  }

  function authenticated(req, res, next) {
    const session = sessionFor(req);
    if (!session) return res.status(401).json({ error: 'Meld je opnieuw aan.' });
    if (!['GET', 'HEAD'].includes(req.method) && req.get('X-CSRF-Token') !== session.csrf) {
      return res.status(403).json({ error: 'Ongeldige sessie. Vernieuw de pagina.' });
    }
    next();
  }

  function parseId(value) {
    return /^[1-9]\d{0,14}$/.test(value) ? Number(value) : null;
  }

  function saveProject(req, res) {
    const id = req.params.id ? parseId(req.params.id) : null;
    const existingProject = id ? db.prepare('SELECT show_on_home FROM projects WHERE id = ?').get(id) : null;
    if (req.params.id && !existingProject) {
      return res.status(404).json({ error: 'Project niet gevonden.' });
    }
    const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
    const label = typeof req.body.label === 'string' ? req.body.label.trim() : '';
    const description = typeof req.body.description === 'string' ? req.body.description.trim() : '';
    if (!title || title.length > 100 || !label || label.length > 50 || !description || description.length > 1000) {
      return res.status(400).json({ error: 'Vul een titel, categorie en beschrijving in binnen de toegestane lengte.' });
    }
    if (req.body.showOnHome !== undefined && !['0', '1'].includes(req.body.showOnHome)) {
      return res.status(400).json({ error: 'Ongeldige instelling voor de homepagina.' });
    }
    const showOnHome = req.body.showOnHome === undefined
      ? (existingProject ? existingProject.show_on_home : 1)
      : Number(req.body.showOnHome);
    let removed;
    try {
      removed = JSON.parse(req.body.removed || '[]');
    } catch {
      return res.status(400).json({ error: 'Ongeldige fotoselectie.' });
    }
    if (!Array.isArray(removed) || removed.some((value) => !Number.isSafeInteger(value) || value <= 0)) {
      return res.status(400).json({ error: 'Ongeldige fotoselectie.' });
    }
    const existing = id ? db.prepare('SELECT id FROM project_photos WHERE project_id = ? ORDER BY position, id').all(id).map((photo) => photo.id) : [];
    if (removed.some((photoId) => !existing.includes(photoId))) {
      return res.status(400).json({ error: 'Ongeldige fotoselectie.' });
    }
    const retained = existing.filter((photoId) => !removed.includes(photoId));
    let photoOrder = retained;
    if (req.body.photoOrder !== undefined) {
      try {
        photoOrder = JSON.parse(req.body.photoOrder);
      } catch {
        return res.status(400).json({ error: 'Ongeldige fotovolgorde.' });
      }
      if (!Array.isArray(photoOrder) || photoOrder.length !== retained.length ||
          new Set(photoOrder).size !== retained.length || photoOrder.some((photoId) => !retained.includes(photoId))) {
        return res.status(400).json({ error: 'Ongeldige fotovolgorde.' });
      }
    }
    const cover = req.body.cover ? parseId(req.body.cover) : null;
    if (req.body.cover && (!cover || !retained.includes(cover))) {
      return res.status(400).json({ error: 'Kies een bestaande foto die niet wordt verwijderd als omslagfoto.' });
    }
    const files = req.files || [];
    if (retained.length + files.length < 1 || retained.length + files.length > maxPhotos) {
      return res.status(400).json({ error: `Een project moet 1 tot ${maxPhotos} foto's hebben.` });
    }
    const types = files.map((file) => imageType(file.buffer));
    if (types.some((type) => !type)) {
      return res.status(400).json({ error: 'Gebruik alleen JPEG-, PNG- of WebP-afbeeldingen.' });
    }

    db.exec('BEGIN');
    try {
      const projectId = id || Number(db.prepare('INSERT INTO projects (title, label, description, show_on_home, position) VALUES (?, ?, ?, ?, (SELECT COALESCE(MIN(position), 0) - 1 FROM projects))').run(title, label, description, showOnHome).lastInsertRowid);
      if (id) db.prepare('UPDATE projects SET title = ?, label = ?, description = ?, show_on_home = ? WHERE id = ?').run(title, label, description, showOnHome, id);
      const removePhoto = db.prepare('DELETE FROM project_photos WHERE id = ? AND project_id = ?');
      for (const photoId of removed) removePhoto.run(photoId, projectId);
      const ordered = cover ? [cover, ...photoOrder.filter((photoId) => photoId !== cover)] : photoOrder;
      const updatePosition = db.prepare('UPDATE project_photos SET position = ? WHERE id = ? AND project_id = ?');
      ordered.forEach((photoId, position) => updatePosition.run(position, photoId, projectId));
      const insertPhoto = db.prepare('INSERT INTO project_photos (project_id, position, content_type, data) VALUES (?, ?, ?, ?)');
      files.forEach((file, index) => insertPhoto.run(projectId, ordered.length + index, types[index], file.buffer));
      db.exec('COMMIT');
      res.status(id ? 200 : 201).json({ ok: true, id: projectId });
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  app.get('/api/projects', (req, res) => res.json(projectList(req.query.home === '1')));
  app.get('/api/project-photos/:id', (req, res) => {
    const id = parseId(req.params.id);
    const photo = id && db.prepare('SELECT content_type, data FROM project_photos WHERE id = ?').get(id);
    if (!photo) return res.status(404).json({ error: 'Foto niet gevonden.' });
    res.set({ 'Content-Type': photo.content_type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=86400' });
    res.send(Buffer.from(photo.data));
  });

  app.post('/api/admin/login', (req, res) => {
    const password = process.env.GDS_ADMIN_PASSWORD || '';
    if (password.length < 10) return res.status(503).json({ error: 'Het beheerderswachtwoord is niet ingesteld of bevat minder dan 10 tekens. Neem contact op met de beheerder.' });
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    let attempt = attempts.get(ip);
    if (!attempt || attempt.started + loginWindow <= now) attempt = { started: now, count: 0 };
    if (attempt.count >= 5) return res.status(429).json({ error: 'Te veel pogingen. Probeer het over 15 minuten opnieuw.' });
    attempt.count++;
    attempts.set(ip, attempt);
    const supplied = typeof req.body.password === 'string' ? req.body.password : '';
    const digest = (value) => crypto.createHash('sha256').update(value).digest();
    if (!crypto.timingSafeEqual(digest(password), digest(supplied))) {
      return res.status(401).json({ error: 'Onjuist wachtwoord.' });
    }
    attempts.delete(ip);
    const token = crypto.randomBytes(32).toString('hex');
    const csrf = crypto.randomBytes(32).toString('hex');
    sessions.set(token, { csrf, expires: now + sessionLifetime });
    res.cookie('gds_admin', token, { httpOnly: true, sameSite: 'strict', secure: req.secure || process.env.GDS_SECURE_COOKIE === '1', maxAge: sessionLifetime, path: '/' });
    res.set('Cache-Control', 'no-store').json({ csrf });
  });

  app.get('/api/admin/session', authenticated, (req, res) => {
    res.set('Cache-Control', 'no-store').json({ csrf: sessionFor(req).csrf });
  });
  app.post('/api/admin/logout', authenticated, (req, res) => {
    const match = /(?:^|;\s*)gds_admin=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '');
    sessions.delete(match[1]);
    res.clearCookie('gds_admin', { path: '/' }).json({ ok: true });
  });
  app.get('/api/admin/projects', authenticated, (req, res) => res.set('Cache-Control', 'no-store').json(projectList()));
  const handleUpload = (req, res, next) => upload(req, res, (error) => {
    if (error instanceof multer.MulterError) return res.status(400).json({ error: 'Maximaal 10 foto’s per keer en 5 MB per foto.' });
    if (error) return next(error);
    next();
  });
  app.post('/api/admin/projects', authenticated, handleUpload, saveProject);
  app.put('/api/admin/projects/:id', authenticated, handleUpload, saveProject);
  app.put('/api/admin/project-order', authenticated, (req, res) => {
    const ids = req.body && req.body.ids;
    if (!Array.isArray(ids) || ids.some((id) => !Number.isSafeInteger(id) || id <= 0) || new Set(ids).size !== ids.length) {
      return res.status(400).json({ error: 'Ongeldige projectvolgorde.' });
    }
    const existing = db.prepare('SELECT id FROM projects').all().map((project) => project.id);
    if (ids.length !== existing.length || ids.some((id) => !existing.includes(id))) {
      return res.status(409).json({ error: 'De projecten zijn gewijzigd. Vernieuw de pagina en probeer opnieuw.' });
    }
    db.exec('BEGIN');
    try {
      const update = db.prepare('UPDATE projects SET position = ? WHERE id = ?');
      ids.forEach((id, position) => update.run(position, id));
      db.exec('COMMIT');
      res.json({ ok: true });
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  });
  app.patch('/api/admin/projects/:id/home', authenticated, (req, res) => {
    if (!req.body || typeof req.body.showOnHome !== 'boolean') {
      return res.status(400).json({ error: 'Ongeldige instelling voor de homepagina.' });
    }
    const id = parseId(req.params.id);
    if (!id || !db.prepare('UPDATE projects SET show_on_home = ? WHERE id = ?').run(Number(req.body.showOnHome), id).changes) {
      return res.status(404).json({ error: 'Project niet gevonden.' });
    }
    res.json({ ok: true });
  });
  app.delete('/api/admin/projects/:id', authenticated, (req, res) => {
    const id = parseId(req.params.id);
    if (!id || !db.prepare('DELETE FROM projects WHERE id = ?').run(id).changes) {
      return res.status(404).json({ error: 'Project niet gevonden.' });
    }
    res.json({ ok: true });
  });
}

module.exports = setupProjects;
