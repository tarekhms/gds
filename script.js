const menuToggle = document.querySelector(".menu-toggle");
const navigation = document.querySelector(".primary-navigation");
const currentYear = document.querySelector("#current-year");
const contactForm = document.querySelector("#contact-form");
const formStatus = document.querySelector("#form-status");
const projectGrid = document.querySelector("#project-grid");
const projectStatus = document.querySelector("#project-status");

if (projectGrid && projectStatus) {
  const homeOnly = projectGrid.dataset.homeOnly === "true";
  const lightbox = document.createElement("dialog");
  lightbox.className = "project-lightbox";
  lightbox.setAttribute("aria-labelledby", "project-lightbox-title");
  lightbox.innerHTML = `
    <div class="project-lightbox-header">
      <h2 id="project-lightbox-title"></h2>
      <button type="button" class="project-lightbox-close" aria-label="Galerij sluiten" autofocus>×</button>
    </div>
    <div class="project-lightbox-content">
      <img class="project-lightbox-image" alt="">
      <button type="button" class="project-lightbox-nav project-lightbox-previous" aria-label="Vorige foto">‹</button>
      <button type="button" class="project-lightbox-nav project-lightbox-next" aria-label="Volgende foto">›</button>
    </div>
    <p class="project-lightbox-position" aria-live="polite"></p>
  `;
  document.body.append(lightbox);
  const lightboxTitle = lightbox.querySelector("#project-lightbox-title");
  const lightboxImage = lightbox.querySelector(".project-lightbox-image");
  const lightboxPrevious = lightbox.querySelector(".project-lightbox-previous");
  const lightboxNext = lightbox.querySelector(".project-lightbox-next");
  const lightboxPosition = lightbox.querySelector(".project-lightbox-position");
  let lightboxProject;
  let lightboxIndex = 0;

  function showLightboxPhoto(index) {
    lightboxIndex = (index + lightboxProject.photos.length) % lightboxProject.photos.length;
    lightboxImage.src = `/api/project-photos/${lightboxProject.photos[lightboxIndex]}`;
    lightboxImage.alt = `${lightboxProject.title}, foto ${lightboxIndex + 1} van ${lightboxProject.photos.length}`;
    lightboxPosition.textContent = `${lightboxIndex + 1} / ${lightboxProject.photos.length}`;
  }

  function openLightbox(project, index) {
    lightboxProject = project;
    lightboxTitle.textContent = project.title;
    lightboxPrevious.hidden = project.photos.length < 2;
    lightboxNext.hidden = project.photos.length < 2;
    showLightboxPhoto(index);
    lightbox.showModal();
  }

  lightbox.querySelector(".project-lightbox-close").addEventListener("click", () => lightbox.close());
  lightboxPrevious.addEventListener("click", () => showLightboxPhoto(lightboxIndex - 1));
  lightboxNext.addEventListener("click", () => showLightboxPhoto(lightboxIndex + 1));
  lightbox.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      lightbox.close();
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      showLightboxPhoto(lightboxIndex + (event.key === "ArrowLeft" ? -1 : 1));
    }
  });
  lightbox.addEventListener("click", (event) => {
    if (event.target === lightbox) {
      const bounds = lightbox.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right ||
          event.clientY < bounds.top || event.clientY > bounds.bottom) lightbox.close();
    }
  });

  fetch(homeOnly ? "/api/projects?home=1" : "/api/projects")
    .then((response) => {
      if (!response.ok) throw new Error("Projecten konden niet worden geladen.");
      return response.json();
    })
    .then((projects) => {
      projectStatus.textContent = projects.length ? "" : (homeOnly
        ? "Er zijn momenteel geen projecten geselecteerd voor de homepagina."
        : "Er zijn momenteel geen projecten om te tonen.");
      for (const project of projects) {
        const card = document.createElement("article");
        card.className = "project-card";
        const image = document.createElement("img");
        image.src = `/api/project-photos/${project.photos[0]}`;
        image.alt = `Projectfoto: ${project.title}`;
        image.loading = "lazy";
        const imageButton = document.createElement("button");
        imageButton.type = "button";
        imageButton.className = "project-photo-trigger";
        imageButton.setAttribute("aria-label", `Bekijk foto's van ${project.title}`);
        imageButton.append(image);
        let currentPhoto = 0;
        imageButton.addEventListener("click", () => openLightbox(project, currentPhoto));
        let projectImage = imageButton;
        if (project.photos.length > 1) {
          const gallery = document.createElement("div");
          gallery.className = "project-image-gallery";
          const previous = document.createElement("button");
          previous.type = "button";
          previous.className = "project-image-nav project-image-previous";
          previous.setAttribute("aria-label", `Vorige foto van ${project.title}`);
          previous.textContent = "‹";
          const next = document.createElement("button");
          next.type = "button";
          next.className = "project-image-nav project-image-next";
          next.setAttribute("aria-label", `Volgende foto van ${project.title}`);
          next.textContent = "›";
          const position = document.createElement("span");
          position.className = "project-image-position";
          position.setAttribute("aria-live", "polite");
          function showPhoto(index) {
            currentPhoto = (index + project.photos.length) % project.photos.length;
            image.src = `/api/project-photos/${project.photos[currentPhoto]}`;
            image.alt = `${project.title}, foto ${currentPhoto + 1} van ${project.photos.length}`;
            position.textContent = `${currentPhoto + 1} / ${project.photos.length}`;
          }
          previous.addEventListener("click", () => showPhoto(currentPhoto - 1));
          next.addEventListener("click", () => showPhoto(currentPhoto + 1));
          showPhoto(0);
          gallery.append(imageButton, previous, next, position);
          projectImage = gallery;
        }
        const copy = document.createElement("div");
        copy.className = "project-copy";
        const label = document.createElement("span");
        label.className = "project-label";
        label.textContent = project.label;
        const title = document.createElement("h3");
        title.textContent = project.title;
        const description = document.createElement("p");
        description.textContent = project.description;
        copy.append(label, title, description);
        card.append(projectImage, copy);
        projectGrid.append(card);
      }
    })
    .catch(() => {
      projectStatus.textContent = "De projecten konden niet worden geladen. Probeer het later opnieuw.";
    });
}

if (menuToggle && navigation) {
  const menuLabel = menuToggle.querySelector(".sr-only");

  menuToggle.addEventListener("click", () => {
    const isExpanded = menuToggle.getAttribute("aria-expanded") === "true";
    menuToggle.setAttribute("aria-expanded", String(!isExpanded));
    navigation.classList.toggle("is-open", !isExpanded);
    if (menuLabel) {
      menuLabel.textContent = isExpanded ? "Menu openen" : "Menu sluiten";
    }
  });

  navigation.addEventListener("click", (event) => {
    if (event.target instanceof HTMLAnchorElement) {
      menuToggle.setAttribute("aria-expanded", "false");
      navigation.classList.remove("is-open");
      if (menuLabel) {
        menuLabel.textContent = "Menu openen";
      }
    }
  });
}

if (currentYear) {
  currentYear.textContent = String(new Date().getFullYear());
}

if (contactForm && formStatus) {
  contactForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const submitButton = contactForm.querySelector('button[type="submit"]');
    const originalButtonText = submitButton.textContent.trim();
    const formData = new FormData(contactForm);
    const values = Object.fromEntries(formData.entries());

    submitButton.disabled = true;
    submitButton.textContent = "Bericht wordt verzonden...";
    formStatus.textContent = "";
    formStatus.classList.remove("is-error");

    try {
      const response = await fetch(contactForm.action, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values)
      });
      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Je bericht kon niet worden verzonden.");
      }

      formStatus.textContent = result.message;
      contactForm.reset();
    } catch (error) {
      formStatus.textContent = error.message || "Er is iets misgegaan. Probeer het later opnieuw.";
      formStatus.classList.add("is-error");
    } finally {
      submitButton.disabled = false;
      submitButton.textContent = originalButtonText;
    }
  });
}
