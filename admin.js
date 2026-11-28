const statusMessage = document.querySelector("#status");
const loginSection = document.querySelector("#login-section");
const loginForm = document.querySelector("#login-form");
const dashboard = document.querySelector("#dashboard");
const logoutButton = document.querySelector("#logout");
const projectList = document.querySelector("#project-list");
const editor = document.querySelector("#editor");
const editorTitle = document.querySelector("#editor-title");
const projectForm = document.querySelector("#project-form");
const photoList = document.querySelector("#photo-list");
const existingPhotos = document.querySelector("#existing-photos");
let csrf = "";
let editingId = null;
let visibilityPending = false;
let projectSaving = false;

function updateControls() {
  const disabled = visibilityPending || projectSaving;
  projectList.querySelectorAll(".project-visibility").forEach((input) => { input.disabled = disabled; });
  projectList.querySelectorAll(".project-actions button").forEach((button) => {
    button.disabled = disabled || button.dataset.boundaryDisabled === "true";
  });
  projectForm.querySelector('button[type="submit"]').disabled = disabled;
}

function showStatus(message, error = false) {
  statusMessage.textContent = message;
  statusMessage.classList.toggle("error", error);
}

async function request(url, options = {}) {
  const headers = { ...options.headers };
  if (csrf && options.method && options.method !== "GET") headers["X-CSRF-Token"] = csrf;
  const response = await fetch(url, { ...options, headers });
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401 && url !== "/api/admin/login") showLogin();
    if (response.status === 404 && result.error === "Pagina niet gevonden." && url.endsWith("/home")) {
      throw new Error("De server moet opnieuw worden gestart om deze instelling te gebruiken.");
    }
    throw new Error(result.error || "Er is iets misgegaan.");
  }
  return result;
}

function showLogin() {
  csrf = "";
  loginSection.hidden = false;
  dashboard.hidden = true;
  logoutButton.hidden = true;
  editor.hidden = true;
}

function showDashboard() {
  loginSection.hidden = true;
  dashboard.hidden = false;
  logoutButton.hidden = false;
}

function updatePhotoOrder() {
  const items = [...photoList.querySelectorAll(".photo-item")];
  items.forEach((item, index) => {
    item.querySelector("img").alt = `Foto ${index + 1}`;
    item.querySelector(".photo-up").disabled = index === 0;
    item.querySelector(".photo-down").disabled = index === items.length - 1;
    item.querySelector(".photo-up").setAttribute("aria-label", `Foto ${index + 1} naar boven`);
    item.querySelector(".photo-down").setAttribute("aria-label", `Foto ${index + 1} naar beneden`);
  });
  if (items.length) items[0].querySelector('input[name="cover"]').checked = true;
}

function openEditor(project) {
  editingId = project ? project.id : null;
  projectForm.reset();
  editorTitle.textContent = project ? "Project bewerken" : "Nieuw project";
  projectForm.elements.title.value = project ? project.title : "";
  projectForm.elements.label.value = project ? project.label : "";
  projectForm.elements.description.value = project ? project.description : "";
  projectForm.elements.showOnHome.checked = project ? project.showOnHome : true;
  photoList.replaceChildren();
  existingPhotos.hidden = !project;
  if (project) {
    project.photos.forEach((id, index) => {
      const item = document.createElement("div");
      item.className = "photo-item";
      item.dataset.photoId = String(id);
      const image = document.createElement("img");
      image.src = `/api/project-photos/${id}`;
      image.alt = `Foto ${index + 1} van ${project.title}`;
      const coverLabel = document.createElement("label");
      const cover = document.createElement("input");
      cover.type = "radio";
      cover.name = "cover";
      cover.value = String(id);
      cover.checked = index === 0;
      cover.addEventListener("change", () => {
        photoList.prepend(item);
        updatePhotoOrder();
      });
      coverLabel.append(cover, " Omslagfoto");
      const removeLabel = document.createElement("label");
      const remove = document.createElement("input");
      remove.type = "checkbox";
      remove.name = "removePhoto";
      remove.value = String(id);
      removeLabel.append(remove, " Verwijderen");
      const order = document.createElement("div");
      order.className = "photo-order";
      const up = document.createElement("button");
      up.type = "button";
      up.className = "secondary photo-up";
      up.textContent = "↑";
      up.addEventListener("click", () => {
        if (item.previousElementSibling) photoList.insertBefore(item, item.previousElementSibling);
        updatePhotoOrder();
      });
      const down = document.createElement("button");
      down.type = "button";
      down.className = "secondary photo-down";
      down.textContent = "↓";
      down.addEventListener("click", () => {
        if (item.nextElementSibling) photoList.insertBefore(item.nextElementSibling, item);
        updatePhotoOrder();
      });
      order.append(up, down);
      item.append(image, coverLabel, removeLabel, order);
      photoList.append(item);
    });
    updatePhotoOrder();
  }
  editor.hidden = false;
  showStatus("");
  editor.scrollIntoView({ behavior: "smooth", block: "start" });
  projectForm.elements.title.focus({ preventScroll: true });
}

async function loadProjects() {
  const projects = await request("/api/admin/projects");
  projectList.replaceChildren();
  if (!projects.length) {
    projectList.textContent = "Er zijn nog geen projecten.";
    return;
  }
  for (const [index, project] of projects.entries()) {
    const row = document.createElement("article");
    row.className = "project-row";
    const info = document.createElement("div");
    info.className = "project-info";
    const image = document.createElement("img");
    image.className = "project-thumbnail";
    image.src = `/api/project-photos/${project.photos[0]}`;
    image.alt = "";
    image.loading = "lazy";
    const details = document.createElement("div");
    const title = document.createElement("h3");
    title.textContent = project.title;
    const meta = document.createElement("p");
    meta.textContent = `${project.label} · ${project.photos.length} foto('s)`;
    const visibilityLabel = document.createElement("label");
    visibilityLabel.className = "checkbox-label";
    const visibility = document.createElement("input");
    visibility.type = "checkbox";
    visibility.className = "project-visibility";
    visibility.checked = project.showOnHome;
    visibility.setAttribute("aria-label", `${project.title} tonen op de homepagina`);
    visibility.addEventListener("change", async () => {
      const selected = visibility.checked;
      visibilityPending = true;
      updateControls();
      try {
        await request(`/api/admin/projects/${project.id}/home`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ showOnHome: selected })
        });
        project.showOnHome = selected;
        if (!editor.hidden && editingId === project.id) projectForm.elements.showOnHome.checked = selected;
        showStatus("Instelling voor de homepagina opgeslagen.");
      } catch (error) {
        visibility.checked = project.showOnHome;
        showStatus(error.message, true);
      } finally {
        visibilityPending = false;
        updateControls();
      }
    });
    visibilityLabel.append(visibility, " Toon op de homepagina");
    details.append(title, meta, visibilityLabel);
    info.append(image, details);
    const actions = document.createElement("div");
    actions.className = "project-actions";
    for (const [direction, offset] of [["boven", -1], ["beneden", 1]]) {
      const move = document.createElement("button");
      move.type = "button";
      move.className = "secondary";
      move.textContent = offset < 0 ? "↑" : "↓";
      move.setAttribute("aria-label", `${project.title} naar ${direction}`);
      move.dataset.boundaryDisabled = String(index + offset < 0 || index + offset >= projects.length);
      move.addEventListener("click", async () => {
        const ids = projects.map((entry) => entry.id);
        [ids[index], ids[index + offset]] = [ids[index + offset], ids[index]];
        let moved = false;
        projectSaving = true;
        updateControls();
        try {
          await request("/api/admin/project-order", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ids })
          });
          await loadProjects();
          moved = true;
          showStatus("Projectvolgorde opgeslagen.");
        } catch (error) {
          showStatus(error.message, true);
        } finally {
          projectSaving = false;
          updateControls();
          if (moved) {
            const buttons = [...projectList.querySelectorAll(".project-actions button")];
            const sameDirection = buttons.find((button) => button.getAttribute("aria-label") === `${project.title} naar ${direction}`);
            const otherDirection = buttons.find((button) => button.getAttribute("aria-label") === `${project.title} naar ${offset < 0 ? "beneden" : "boven"}`);
            const focusTarget = sameDirection && !sameDirection.disabled ? sameDirection : otherDirection;
            if (focusTarget && !focusTarget.disabled) focusTarget.focus();
          }
        }
      });
      actions.append(move);
    }
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "secondary";
    edit.textContent = "Bewerken";
    edit.setAttribute("aria-label", `${project.title} bewerken`);
    edit.addEventListener("click", () => openEditor(project));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "danger";
    remove.textContent = "Verwijderen";
    remove.setAttribute("aria-label", `${project.title} verwijderen`);
    remove.addEventListener("click", async () => {
      if (!confirm(`"${project.title}" en alle foto's definitief verwijderen?`)) return;
      projectSaving = true;
      updateControls();
      try {
        await request(`/api/admin/projects/${project.id}`, { method: "DELETE" });
        if (editingId === project.id) editor.hidden = true;
        await loadProjects();
        showStatus("Project verwijderd.");
      } catch (error) {
        showStatus(error.message, true);
      } finally {
        projectSaving = false;
        updateControls();
      }
    });
    actions.append(edit, remove);
    row.append(info, actions);
    projectList.append(row);
  }
  updateControls();
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = loginForm.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const result = await request("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: loginForm.elements.password.value })
    });
    csrf = result.csrf;
    loginForm.reset();
    showDashboard();
    await loadProjects();
    showStatus("");
  } catch (error) {
    showStatus(error.message, true);
  } finally {
    button.disabled = false;
  }
});

logoutButton.addEventListener("click", async () => {
  try {
    await request("/api/admin/logout", { method: "POST" });
    showLogin();
    showStatus("Je bent afgemeld.");
  } catch (error) {
    showStatus(error.message, true);
  }
});

document.querySelector("#new-project").addEventListener("click", () => openEditor(null));
document.querySelector("#cancel").addEventListener("click", () => { editor.hidden = true; });

projectForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = new FormData(projectForm);
  data.set("showOnHome", projectForm.elements.showOnHome.checked ? "1" : "0");
  const removed = data.getAll("removePhoto").map(Number);
  data.delete("removePhoto");
  if (removed.includes(Number(data.get("cover")))) data.delete("cover");
  data.set("removed", JSON.stringify(removed));
  data.set("photoOrder", JSON.stringify([...photoList.querySelectorAll(".photo-item")]
    .map((item) => Number(item.dataset.photoId)).filter((id) => !removed.includes(id))));
  if (!projectForm.elements.photos.files.length) data.delete("photos");
  projectSaving = true;
  updateControls();
  try {
    await request(editingId ? `/api/admin/projects/${editingId}` : "/api/admin/projects", {
      method: editingId ? "PUT" : "POST",
      body: data
    });
    editor.hidden = true;
    await loadProjects();
    showStatus("Project opgeslagen.");
  } catch (error) {
    showStatus(error.message, true);
  } finally {
    projectSaving = false;
    updateControls();
  }
});

request("/api/admin/session")
  .then(async (result) => {
    csrf = result.csrf;
    showDashboard();
    await loadProjects();
  })
  .catch((error) => {
    showLogin();
    if (error.message !== "Meld je opnieuw aan.") showStatus(error.message, true);
  });
