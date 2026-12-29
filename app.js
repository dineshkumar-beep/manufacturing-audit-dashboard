const STATUS = {
  green: { label: "Green · Meets requirement", short: "Green", symbol: "✓" },
  yellow: { label: "Yellow · Action needed", short: "Yellow", symbol: "!" },
  red: { label: "Red · Critical", short: "Red", symbol: "!" },
  na: { label: "Not applicable", short: "N/A", symbol: "—" },
  unassessed: { label: "Unassessed", short: "Unassessed", symbol: "·" }
};

const PROFILE_FIELDS = [
  ["supplierName", "Organization name", "e.g. Company name"],
  ["siteCode", "Site / facility code", "Site code"],
  ["location", "Location", "City, country"],
  ["assessmentDate", "Assessment date", "", "date"],
  ["contactName", "Site contact", "Name"],
  ["contactPhone", "Contact phone", "Phone number"],
  ["contactEmail", "Contact email", "name@company.com", "email"],
  ["commodity", "Commodity / program", "Program or commodity"],
  ["auditorName", "Auditor name", "Name"],
  ["auditorPhone", "Auditor phone", "Phone number"],
  ["auditorEmail", "Auditor email", "name@company.com", "email"]
];

const STORAGE_KEY = "manufacturing-audit-v1";
const DB_NAME = "manufacturing-audit-evidence";
const DB_VERSION = 1;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
let questions = [];
let profile = {};
let db;
let saveTimer;
let toastTimer;
let previewUrl;
const attachmentCache = new Map();

const $ = (selector, root = document) => root.querySelector(selector);
const questionList = $("#question-list");
const toastEl = $("#toast");

function showToast(message, isError = false) {
  toastEl.textContent = message;
  toastEl.classList.toggle("error", isError);
  toastEl.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("visible"), 3600);
}

function escapeCsv(value) {
  return `"${String(value ?? "").replaceAll('"', '""')}"`;
}

function loadSavedState() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return false;
    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed.questions) || !parsed.profile || typeof parsed.profile !== "object") {
      throw new Error("Saved assessment has an unsupported format.");
    }
    const byId = new Map(parsed.questions.map(item => [item.id, item]));
    questions = questions.map(original => ({ ...original, ...(byId.get(original.id) || {}) }));
    profile = parsed.profile;
    return true;
  } catch (error) {
    console.error("Could not load the saved assessment.", error);
    showToast("Saved assessment could not be loaded. Workbook values are shown; your saved data was left untouched.", true);
    return false;
  }
}

function saveState() {
  $("#saved-state").innerHTML = '<span class="saved-dot"></span> Saving…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ questions, profile }));
      $("#saved-state").innerHTML = '<span class="saved-dot"></span> Saved in this browser';
    } catch (error) {
      console.error("Could not save assessment changes.", error);
      $("#saved-state").textContent = "Save failed";
      showToast("Assessment changes could not be saved in this browser. Check available storage space.", true);
    }
  }, 250);
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) {
      reject(new Error("This browser does not support local evidence storage."));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains("files")) {
        const store = database.createObjectStore("files", { keyPath: "id" });
        store.createIndex("questionId", "questionId", { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open evidence storage."));
  });
}

function transact(mode, callback) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("files", mode);
    const request = callback(tx.objectStore("files"));
    let result;
    request.onsuccess = () => { result = request.result; };
    request.onerror = () => reject(request.error || new Error("Evidence storage operation failed."));
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error || new Error("Evidence storage transaction failed."));
  });
}

async function getFiles(questionId) {
  if (!db) return [];
  const rows = await transact("readonly", store => store.index("questionId").getAll(questionId));
  return rows.sort((a, b) => a.addedAt.localeCompare(b.addedAt));
}

function renderProfile() {
  const container = $("#supplier-fields");
  container.replaceChildren();
  for (const [key, label, placeholder, type = "text"] of PROFILE_FIELDS) {
    const field = document.createElement("div");
    field.className = "field";
    const inputId = `profile-${key}`;
    const labelEl = document.createElement("label");
    labelEl.htmlFor = inputId;
    labelEl.textContent = label;
    const input = document.createElement("input");
    input.id = inputId;
    input.type = type;
    input.dataset.profileKey = key;
    input.placeholder = placeholder;
    input.value = profile[key] || "";
    field.append(labelEl, input);
    container.append(field);
  }
}

function populateProcessFilter() {
  const select = $("#process-filter");
  const processes = [...new Set(questions.map(q => q.process).filter(Boolean))];
  for (const process of processes) {
    const option = document.createElement("option");
    option.value = process;
    option.textContent = process;
    select.append(option);
  }
}

function field(label, value, { kind = "text", name, placeholder = "", wide = false } = {}) {
  const wrapper = document.createElement("div");
  wrapper.className = `field${wide ? " field-wide" : ""}`;
  const id = `${name}-${Math.random().toString(36).slice(2, 8)}`;
  const labelEl = document.createElement("label");
  labelEl.htmlFor = id;
  labelEl.textContent = label;
  let control;
  if (kind === "textarea") {
    control = document.createElement("textarea");
    control.placeholder = placeholder;
    control.value = value || "";
  } else if (kind === "status") {
    control = document.createElement("select");
    control.className = "status-select";
    control.dataset.status = value;
    for (const key of Object.keys(STATUS)) {
      const option = document.createElement("option");
      option.value = key;
      option.textContent = STATUS[key].label;
      control.append(option);
    }
    control.value = STATUS[value] ? value : "unassessed";
    control.dataset.status = control.value;
  } else {
    control = document.createElement("input");
    control.type = kind;
    control.placeholder = placeholder;
    control.value = value || "";
  }
  control.id = id;
  control.dataset.field = name;
  wrapper.append(labelEl, control);
  return wrapper;
}

function statusSymbol(status) {
  const symbol = document.createElement("span");
  symbol.className = `status-symbol ${status}`;
  symbol.textContent = (STATUS[status] || STATUS.unassessed).symbol;
  symbol.setAttribute("aria-hidden", "true");
  return symbol;
}

function buildQuestionCard(question, isFirstMatch) {
  const card = document.createElement("details");
  card.className = "question-card";
  card.dataset.questionId = question.id;
  card.classList.add(`rating-${question.status}`);
  if (isFirstMatch && question.status === "yellow") card.open = true;

  const summary = document.createElement("summary");
  summary.append(statusSymbol(question.status));
  const copy = document.createElement("span");
  copy.className = "question-summary-copy";
  const meta = document.createElement("span");
  meta.className = "question-summary-meta";
  const id = document.createElement("span");
  id.className = "question-id";
  id.textContent = question.id;
  const process = document.createElement("span");
  process.className = "process-tag";
  process.textContent = question.process || "General";
  process.title = question.process || "General";
  meta.append(id, process);
  const title = document.createElement("span");
  title.className = "question-title";
  title.textContent = question.requirement;
  copy.append(meta, title);
  const badge = document.createElement("span");
  badge.className = `status-badge ${question.status}`;
  badge.textContent = (STATUS[question.status] || STATUS.unassessed).short;
  const chevron = document.createElement("span");
  chevron.className = "summary-chevron";
  chevron.textContent = "⌄";
  chevron.setAttribute("aria-hidden", "true");
  summary.append(copy, badge, chevron);

  const detail = document.createElement("div");
  detail.className = "question-detail";
  if (question.expectation) {
    const expectation = document.createElement("div");
    expectation.className = "expectation-block";
    const label = document.createElement("div");
    label.className = "expectation-label";
    label.textContent = "Expectation";
    const text = document.createElement("p");
    text.textContent = question.expectation;
    expectation.append(label, text);
    detail.append(expectation);
  }
  const fields = document.createElement("div");
  fields.className = "detail-fields";
  fields.append(
    field("Assessment status", question.status, { kind: "status", name: "status" }),
    field("Action owner", question.responsible, { name: "responsible", placeholder: "Assign an owner" }),
    field("Due date", question.dueDate, { kind: "date", name: "dueDate" }),
    field("Evidence notes / comments", question.evidence, { kind: "textarea", name: "evidence", placeholder: "Describe the evidence supporting this requirement…", wide: true }),
    field("Action plan", question.actionPlan, { kind: "textarea", name: "actionPlan", placeholder: "Define actions needed to close this requirement…", wide: true }),
    field("Start date", question.startDate, { kind: "date", name: "startDate" }),
    field("Completed date", question.completedDate, { kind: "date", name: "completedDate" })
  );
  detail.append(fields);

  const evidencePanel = document.createElement("section");
  evidencePanel.className = "evidence-panel";
  evidencePanel.setAttribute("aria-label", `Uploaded evidence for ${question.id}`);
  const heading = document.createElement("div");
  heading.className = "evidence-heading";
  const evidenceTitle = document.createElement("div");
  evidenceTitle.className = "evidence-title";
  const strong = document.createElement("strong");
  strong.textContent = "Evidence files";
  const hint = document.createElement("span");
  hint.textContent = "Attach supporting documents, photos, or records (25 MB max per file)";
  evidenceTitle.append(strong, hint);
  const uploadLabel = document.createElement("label");
  uploadLabel.className = "button button-outline upload-control";
  uploadLabel.textContent = "＋ Add evidence";
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.dataset.uploadQuestion = question.id;
  input.setAttribute("aria-label", `Upload evidence for ${question.id}`);
  uploadLabel.append(input);
  heading.append(evidenceTitle, uploadLabel);
  const list = document.createElement("div");
  list.className = "attachment-list";
  list.dataset.attachmentsFor = question.id;
  const loading = document.createElement("div");
  loading.className = "attachment-empty";
  loading.textContent = db ? "Loading evidence…" : "Evidence storage is unavailable.";
  list.append(loading);
  evidencePanel.append(heading, list);
  detail.append(evidencePanel);
  card.append(summary, detail);
  return card;
}

function questionMatches(question, query, selectedStatus, selectedProcess) {
  if (selectedStatus !== "all" && question.status !== selectedStatus) return false;
  if (selectedProcess !== "all" && question.process !== selectedProcess) return false;
  if (!query) return true;
  const searchable = [question.id, question.process, question.expectation, question.requirement, question.evidence, question.actionPlan, question.responsible].join(" ").toLowerCase();
  return searchable.includes(query);
}

function renderQuestions() {
  const query = $("#search-input").value.trim().toLowerCase();
  const status = $("#status-filter").value;
  const processFilter = $("#process-filter").value;
  const matches = questions.filter(q => questionMatches(q, query, status, processFilter));
  questionList.replaceChildren();
  let previousProcess;
  matches.forEach((question, index) => {
    const process = question.process || "General";
    if (process !== previousProcess) {
      const heading = document.createElement("h3");
      heading.className = "group-heading";
      heading.textContent = process;
      questionList.append(heading);
      previousProcess = process;
    }
    questionList.append(buildQuestionCard(question, index === 0));
  });
  $("#result-count").textContent = `${matches.length} of ${questions.length}`;
  $("#empty-state").hidden = matches.length > 0;
  questionList.hidden = matches.length === 0;
  void refreshVisibleAttachments();
}

async function refreshVisibleAttachments() {
  if (!db) return;
  try {
    const allFiles = await transact("readonly", store => store.getAll());
    const grouped = new Map();
    for (const file of allFiles) {
      if (!grouped.has(file.questionId)) grouped.set(file.questionId, []);
      grouped.get(file.questionId).push(file);
    }
    for (const [questionId, files] of grouped) {
      files.sort((a, b) => a.addedAt.localeCompare(b.addedAt));
      attachmentCache.set(questionId, files);
    }
    for (const row of questionList.querySelectorAll("[data-attachments-for]")) {
      renderAttachments(row, grouped.get(row.dataset.attachmentsFor) || []);
    }
  } catch (error) {
    console.error("Could not load evidence files.", error);
    for (const row of questionList.querySelectorAll("[data-attachments-for]")) {
      row.replaceChildren();
      const message = document.createElement("div");
      message.className = "attachment-empty";
      message.textContent = "Evidence files could not be loaded.";
      row.append(message);
    }
  }
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function renderAttachments(container, files) {
  container.replaceChildren();
  if (!files.length) {
    const empty = document.createElement("div");
    empty.className = "attachment-empty";
    empty.textContent = "No files attached yet.";
    container.append(empty);
    return;
  }
  for (const file of files) {
    const row = document.createElement("div");
    row.className = "attachment-row";
    const icon = document.createElement("span");
    icon.className = "file-icon";
    icon.textContent = (file.name.split(".").pop() || "FILE").slice(0, 4).toUpperCase();
    icon.setAttribute("aria-hidden", "true");
    const info = document.createElement("span");
    info.className = "file-info";
    const name = document.createElement("span");
    name.className = "file-name";
    name.textContent = file.name;
    name.title = file.name;
    const meta = document.createElement("span");
    meta.className = "file-meta";
    meta.textContent = `${formatBytes(file.size)} · Added ${new Date(file.addedAt).toLocaleDateString()}`;
    info.append(name, meta);
    const actions = document.createElement("span");
    actions.className = "file-actions";
    const preview = document.createElement("button");
    preview.type = "button";
    preview.className = "text-button";
    preview.dataset.previewFile = file.id;
    preview.dataset.questionId = file.questionId;
    preview.textContent = "View";
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "text-button danger";
    remove.dataset.removeFile = file.id;
    remove.dataset.questionId = file.questionId;
    remove.textContent = "Remove";
    actions.append(preview, remove);
    row.append(icon, info, actions);
    container.append(row);
  }
}

function updateDashboard() {
  const counts = { green: 0, yellow: 0, red: 0, na: 0, unassessed: 0 };
  for (const question of questions) counts[STATUS[question.status] ? question.status : "unassessed"]++;
  const configs = [
    ["green", "Meets requirement", "✓"],
    ["yellow", "Action needed", "!"],
    ["red", "Critical", "!"],
    ["na", "Not applicable", "—"]
  ];
  const metrics = $("#metrics");
  metrics.replaceChildren();
  for (const [key, label, icon] of configs) {
    const card = document.createElement("div");
    card.className = `metric-card metric-${key}`;
    const top = document.createElement("div");
    top.className = "metric-top";
    const labelEl = document.createElement("span");
    labelEl.className = "metric-label";
    labelEl.textContent = label;
    const iconEl = document.createElement("span");
    iconEl.className = "metric-icon";
    iconEl.textContent = icon;
    top.append(labelEl, iconEl);
    const value = document.createElement("div");
    value.className = "metric-value";
    value.textContent = counts[key];
    const foot = document.createElement("div");
    foot.className = "metric-foot";
    foot.textContent = `${questions.length ? Math.round((counts[key] / questions.length) * 100) : 0}% of requirements`;
    card.append(top, value, foot);
    metrics.append(card);
  }
  const assessed = questions.length - counts.unassessed;
  const coverage = questions.length ? Math.round((assessed / questions.length) * 100) : 0;
  $("#assessed-count").innerHTML = `<strong>${assessed} / ${questions.length}</strong> requirements assessed`;
  $("#coverage-copy").textContent = `${assessed} of ${questions.length} have a status · ${counts.unassessed} unassessed`;
  $("#coverage-bar").setAttribute("aria-valuenow", String(coverage));
  $(".progress-fill", $("#coverage-bar")).style.width = `${coverage}%`;
}

function updateStatusPresentation(card, status) {
  card.className = `question-card rating-${status}`;
  const badge = $(".status-badge", card);
  badge.className = `status-badge ${status}`;
  badge.textContent = (STATUS[status] || STATUS.unassessed).short;
  const symbol = $(".status-symbol", card);
  symbol.className = `status-symbol ${status}`;
  symbol.textContent = (STATUS[status] || STATUS.unassessed).symbol;
  const select = $('[data-field="status"]', card);
  select.dataset.status = status;
}

function csvExport() {
  const headings = ["ID", "Process", "Expectation", "Manufacturing requirement", "Status", "Comments / evidence", "Action plan", "Responsible", "Due date", "Start date", "Completed date"];
  const rows = questions.map(q => [
    q.id, q.process, q.expectation, q.requirement, STATUS[q.status]?.short || "Unassessed",
    q.evidence, q.actionPlan, q.responsible, q.dueDate, q.startDate, q.completedDate
  ]);
  const blob = new Blob(["\ufeff", [headings, ...rows].map(row => row.map(escapeCsv).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "manufacturing-audit-assessment.csv";
  anchor.click();
  URL.revokeObjectURL(url);
}

async function uploadFiles(input) {
  const questionId = input.dataset.uploadQuestion;
  const files = [...input.files];
  input.value = "";
  if (!files.length) return;
  if (!db) {
    showToast("Evidence storage is unavailable in this browser.", true);
    return;
  }
  const oversized = files.filter(file => file.size > MAX_FILE_BYTES);
  if (oversized.length) {
    showToast(`${oversized.map(file => file.name).join(", ")} exceeds the 25 MB per-file limit.`, true);
    return;
  }
  try {
    await transact("readwrite", store => {
      let firstRequest;
      for (const file of files) {
        const request = store.add({
          id: crypto.randomUUID(),
          questionId,
          name: file.name,
          type: file.type || "application/octet-stream",
          size: file.size,
          addedAt: new Date().toISOString(),
          blob: file
        });
        if (!firstRequest) firstRequest = request;
      }
      return firstRequest;
    });
    const items = await getFiles(questionId);
    attachmentCache.set(questionId, items);
    const list = $(`[data-attachments-for="${CSS.escape(questionId)}"]`);
    if (list) renderAttachments(list, items);
    showToast(`${files.length} evidence file${files.length === 1 ? "" : "s"} added.`);
  } catch (error) {
    console.error("Could not save evidence files.", error);
    showToast("Evidence files could not be saved. Check available browser storage and try again.", true);
  }
}

function closePreview() {
  $("#preview-dialog").close();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = undefined;
  $("#preview-content").replaceChildren();
}

async function previewFile(fileId, questionId) {
  const files = attachmentCache.get(questionId) || await getFiles(questionId);
  const file = files.find(item => item.id === fileId);
  if (!file) {
    showToast("This evidence file is no longer available.", true);
    return;
  }
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(file.blob);
  $("#preview-title").textContent = file.name;
  const content = $("#preview-content");
  content.replaceChildren();
  const download = $("#download-preview");
  download.href = previewUrl;
  download.download = file.name;
  if (file.type.startsWith("image/")) {
    const image = document.createElement("img");
    image.src = previewUrl;
    image.alt = file.name;
    content.append(image);
  } else if (file.type === "application/pdf") {
    const frame = document.createElement("iframe");
    frame.src = previewUrl;
    frame.title = `Preview of ${file.name}`;
    content.append(frame);
  } else if (file.type.startsWith("text/") || /\.(csv|log|md)$/i.test(file.name)) {
    const pre = document.createElement("pre");
    pre.textContent = await file.blob.text();
    content.append(pre);
  } else {
    const note = document.createElement("p");
    note.className = "preview-note";
    note.textContent = "Preview is not available for this file type. Download the file to view it.";
    content.append(note);
  }
  $("#preview-dialog").showModal();
}

async function removeFile(fileId, questionId) {
  if (!window.confirm("Remove this evidence file from this audit question?")) return;
  try {
    await transact("readwrite", store => store.delete(fileId));
    const items = await getFiles(questionId);
    attachmentCache.set(questionId, items);
    const list = $(`[data-attachments-for="${CSS.escape(questionId)}"]`);
    if (list) renderAttachments(list, items);
    showToast("Evidence file removed.");
  } catch (error) {
    console.error("Could not remove evidence file.", error);
    showToast("Evidence file could not be removed.", true);
  }
}

function bindEvents() {
  $("#search-input").addEventListener("input", renderQuestions);
  $("#status-filter").addEventListener("change", renderQuestions);
  $("#process-filter").addEventListener("change", renderQuestions);
  $("#clear-filters").addEventListener("click", () => {
    $("#search-input").value = "";
    $("#status-filter").value = "all";
    $("#process-filter").value = "all";
    renderQuestions();
  });
  $("#export-button").addEventListener("click", csvExport);
  $("#supplier-fields").addEventListener("input", event => {
    const input = event.target.closest("[data-profile-key]");
    if (!input) return;
    profile[input.dataset.profileKey] = input.value;
    saveState();
  });
  questionList.addEventListener("input", event => {
    const input = event.target.closest("[data-field]");
    const card = event.target.closest("[data-question-id]");
    if (!input || !card) return;
    const question = questions.find(q => q.id === card.dataset.questionId);
    if (!question) return;
    question[input.dataset.field] = input.value;
    if (input.dataset.field === "status") updateStatusPresentation(card, input.value);
    saveState();
    updateDashboard();
  });
  questionList.addEventListener("change", event => {
    const input = event.target.closest("[data-field]");
    const card = event.target.closest("[data-question-id]");
    if (!input || !card) return;
    const question = questions.find(q => q.id === card.dataset.questionId);
    if (!question) return;
    question[input.dataset.field] = input.value;
    if (input.dataset.field === "status") updateStatusPresentation(card, input.value);
    saveState();
    updateDashboard();
  });
  questionList.addEventListener("change", event => {
    const input = event.target.closest("[data-upload-question]");
    if (input) void uploadFiles(input);
  });
  questionList.addEventListener("click", event => {
    const preview = event.target.closest("[data-preview-file]");
    const remove = event.target.closest("[data-remove-file]");
    if (preview) void previewFile(preview.dataset.previewFile, preview.dataset.questionId);
    if (remove) void removeFile(remove.dataset.removeFile, remove.dataset.questionId);
  });
  $("#close-preview").addEventListener("click", closePreview);
  $("#close-preview-footer").addEventListener("click", closePreview);
  $("#preview-dialog").addEventListener("click", event => {
    if (event.target === $("#preview-dialog")) closePreview();
  });
  document.addEventListener("keydown", event => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      $("#search-input").focus();
    }
  });
}

async function init() {
  try {
    const response = await fetch("questions.json");
    if (!response.ok) throw new Error(`Could not load audit questions (${response.status}).`);
    questions = await response.json();
    if (!Array.isArray(questions) || !questions.length) throw new Error("The question list is empty or invalid.");
  } catch (error) {
    console.error("Could not load the assessment.", error);
    questionList.textContent = "The questionnaire could not be loaded. Serve this folder over HTTP and verify questions.json is present.";
    showToast("Could not load the questionnaire.", true);
    return;
  }
  profile = Object.fromEntries(PROFILE_FIELDS.map(([key]) => [key, ""]));
  loadSavedState();
  try {
    db = await openDatabase();
  } catch (error) {
    console.error("Evidence storage is unavailable.", error);
    showToast("Evidence storage could not be initialized. You can still update and export the assessment.", true);
  }
  renderProfile();
  populateProcessFilter();
  updateDashboard();
  bindEvents();
  renderQuestions();
}

void init();
