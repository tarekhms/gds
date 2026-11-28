# GDS Window Cleaning

A responsive Dutch-language landing page for GDS Window Cleaning. It uses
plain HTML, CSS, and browser JavaScript, with a small Express server to deliver
the site and send contact form requests through Brevo SMTP. Node.js 24 or newer
is required for its built-in SQLite support.

## Project management

- Set `GDS_ADMIN_PASSWORD` in the protected environment file to a unique,
  strong password of at least 10 characters. The public site still works when
  it is unset, but login is disabled.
- Set `GDS_DB_PATH` to an absolute path outside the Git checkout, for example
  `/var/lib/gds/projects.sqlite`. The service user needs write permission to
  its parent directory. If unset, the database is stored in the `gds-data`
  directory beside the checkout. The database contains project photos as well
  as text; keep the directory private and back it up regularly (for example
  with SQLite's `.backup` command). Do not replace it during deployments.
- Set `GDS_SECURE_COOKIE=1` on the HTTPS site. Access `/admin` over HTTPS to
  add, edit and delete projects, upload photos, choose a cover and remove
  photos. Sessions expire after eight hours or when the server restarts.
- Choose whether each project appears on the homepage in the project list or
  the editor. Changes from the list are saved immediately. All projects remain
  public on `/projecten`; this setting does not make a project private.
  Existing projects are shown on the homepage by default after upgrading.
- Use the arrows in the project list to reorder projects on both public pages.
  In the editor, reorder existing photos with their arrows and save the project.
  The first photo is the cover; newly uploaded photos can be reordered after
  saving.
- On both project pages, visitors can use the arrows on a project photo to
  browse its images.
- Projects require at least one JPEG, PNG or WebP photo. Each photo is limited
  to 5 MB, with up to 10 uploaded at once and 20 per project.
- On the first start with a new database, the three supplied examples and
  their JPEGs in `projects/1`, `projects/2`, and `projects/3` are imported.
  Include these files when deploying. This happens only once: edits and
  deletions are not overwritten on later starts.

## Configure email

1. Create/verify `info@gdswindows.be` as a sender in Brevo and authenticate the
   `gdswindows.be` domain using the DNS records Brevo provides.
2. Copy `.env.example` to `.env`.
3. Set `BREVO_SMTP_USER` and `BREVO_SMTP_KEY` using the SMTP credentials from
   Brevo. Do not use an API key or your Brevo account password.
4. Set `CONTACT_FROM` to the verified sender and `CONTACT_TO` to
   `info@gdswindows.be`.
5. Automatic confirmations are enabled by default. Set `AUTO_REPLY_ENABLED=0`
   to disable them.

Keep `.env` private and never commit it.

## Run locally

```powershell
npm install
Copy-Item .env.example .env
npm start
```

Fill in the Brevo credentials and project settings in `.env`, then visit
<http://localhost:3000>. The project section requires the running server;
opening the HTML file directly cannot load the database.

## Deploy

Deploy the project to a Node.js host such as the DigitalOcean droplet and
install production dependencies with `npm ci --omit=dev`. Store the email
settings in a protected environment file outside the project directory and
load it into the systemd service with `EnvironmentFile`. Keep the Node process
bound to `127.0.0.1` and proxy public HTTPS traffic through Nginx.

The contact endpoint accepts `POST /api/contact`, limits each client to five
submissions per 15 minutes, and emails form details to `info@gdswindows.be`.

## Content notes

- The projects section features approved GDS client photos. The separate
  impression gallery uses illustrative stock photos, not GDS client work.
- Select a project photo on the homepage or projects page to view and navigate
  that project's photos in a gallery.
- Project data and photos are managed in the control panel and stored in
  SQLite. Only project photos are served publicly; source descriptions and
  other files in the projects directory are not public.
- Google Fonts and the gallery/hero stock photos are loaded from external
  services and require an internet connection.
