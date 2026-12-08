const SERIES_LENGTH = 5;
const STORAGE_KEY = "russian-root-vowels:v1";
const PROGRESS_FORMAT = "russian-root-vowels";
const PROGRESS_VERSION = 1;
const ALL = "all";
const UNLEARNED = "unlearned";

function shuffled(entries, random) {
  const result = [...entries];
  for (let index = result.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

function createTrainer(bank, saved = {}, random = Math.random) {
  const streaks = Object.create(null);
  for (const { id } of bank.groups) {
    const value = saved.streaks?.[id];
    streaks[id] = Number.isInteger(value) && value >= 0 && value <= SERIES_LENGTH ? value : 0;
  }
  let mode = saved.mode === UNLEARNED ? UNLEARNED : ALL;
  let queue = [];
  let current = null;
  let answered = false;

  const isLearned = group => streaks[group] === SERIES_LENGTH;
  const eligible = item => mode === ALL || !isLearned(item.group);

  function next() {
    if (current && !answered) return current;
    queue = queue.filter(eligible);
    if (!queue.length) {
      queue = shuffled(bank.items.filter(eligible), random);
      if (queue.length > 1 && queue[queue.length - 1] === current) {
        queue.unshift(queue.pop());
      }
    }
    current = queue.pop() ?? null;
    answered = false;
    return current;
  }

  function answer(letter) {
    if (!current || answered || !current.options.includes(letter)) return null;
    answered = true;
    const { group, answer: expected } = current;
    const correct = letter === expected;
    streaks[group] = correct ? Math.min(SERIES_LENGTH, streaks[group] + 1) : 0;
    return { item: current, correct, streak: streaks[group] };
  }

  function setMode(selected) {
    if (![ALL, UNLEARNED].includes(selected) || selected === mode) return current;
    mode = selected;
    queue = [];
    answered = true;
    return next();
  }

  return {
    next, answer, setMode, isLearned,
    get mode() { return mode; },
    count: () => bank.items.filter(eligible).length,
    streak: group => streaks[group],
    snapshot: () => ({ mode, streaks: { ...streaks } }),
  };
}

function readProgressFile(text, groups) {
  const data = JSON.parse(text);
  if (!data || data.format !== PROGRESS_FORMAT || data.version !== PROGRESS_VERSION) {
    throw new Error("Этот файл не подходит для тренажёра «Гласные в корне».");
  }
  const progress = data.progress;
  if (!progress || ![ALL, UNLEARNED].includes(progress.mode)
      || !progress.streaks || typeof progress.streaks !== "object" || Array.isArray(progress.streaks)) {
    throw new Error("В файле не удалось прочитать прогресс.");
  }
  const entries = Object.entries(progress.streaks);
  if (!entries.some(([group]) => groups.has(group))
      || entries.some(([, streak]) => !Number.isInteger(streak) || streak < 0 || streak > SERIES_LENGTH)) {
    throw new Error("В файле не удалось прочитать серии ответов.");
  }
  return progress;
}

function initialiseTrainer(bank, artwork) {
  const byId = id => document.getElementById(id);
  const storageStatus = byId("storage-status");
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
  } catch {
    saved = null;
  }
  let trainer = createTrainer(bank, saved ?? {});
  const groups = new Map(bank.groups.map(group => [group.id, group]));
  const modeButtons = [...document.querySelectorAll("[data-mode]")];
  const letterButtons = [...document.querySelectorAll(".letter")];
  const question = byId("question");
  const phrase = byId("phrase");
  const feedback = byId("feedback");
  const illustration = byId("illustration");
  const nextButton = byId("next");
  const importButton = byId("import-progress");
  const fileInput = byId("progress-file");
  const importDialog = byId("import-confirmation");
  const transferStatus = byId("transfer-status");
  const summaries = new Map();
  let pendingImport = null;

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(trainer.snapshot()));
      storageStatus.textContent = "Прогресс сохраняется в этом браузере.";
    } catch {
      storageStatus.textContent = "Прогресс хранится до закрытия страницы.";
    }
  }

  for (const group of bank.groups) {
    const row = document.createElement("li");
    row.className = "group-row";
    row.dataset.group = group.id;
    const name = document.createElement("span");
    name.textContent = group.label;
    const score = document.createElement("span");
    score.className = "group-score";
    const blocks = document.createElement("span");
    blocks.className = "blocks";
    blocks.setAttribute("aria-hidden", "true");
    for (let index = 0; index < SERIES_LENGTH; index++) {
      const block = document.createElement("span");
      block.className = "block";
      blocks.append(block);
    }
    const tally = document.createElement("span");
    score.append(blocks, tally);
    row.append(name, score);
    byId(`${group.kind}-list`).append(row);
    summaries.set(group.id, { row, tally, blocks: [...blocks.children] });
  }

  function updateProgress() {
    const counts = {
      regular: { total: 0, studied: 0 },
      similar: { total: 0, studied: 0 },
    };
    for (const group of bank.groups) {
      const value = trainer.streak(group.id);
      const learned = trainer.isLearned(group.id);
      const { row, tally, blocks } = summaries.get(group.id);
      row.classList.toggle("learned", learned);
      tally.textContent = `${value}/${SERIES_LENGTH}`;
      blocks.forEach((block, index) => block.classList.toggle("on", index < value));
      counts[group.kind].total++;
      if (learned) counts[group.kind].studied++;
    }
    for (const [kind, { total, studied }] of Object.entries(counts)) {
      byId(`${kind}-count`).textContent = `${studied}/${total}`;
    }
    const studied = counts.regular.studied + counts.similar.studied;
    const number = document.createElement("strong");
    number.textContent = studied;
    byId("summary").replaceChildren(number, ` из ${groups.size} групп изучено`);
    const bar = byId("overall-progress");
    bar.max = groups.size;
    bar.value = studied;
    byId("mode-count").textContent = `Заданий в режиме · ${trainer.count()}`;
  }

  function showPhrase(item, resolved) {
    const before = item.start.lastIndexOf(" ") + 1;
    const after = item.end.indexOf(" ") < 0 ? item.end.length : item.end.indexOf(" ");
    const focusWord = document.createElement("span");
    focusWord.className = "focus-word";
    const gap = document.createElement("span");
    gap.className = resolved ? "gap filled" : "gap";
    gap.textContent = resolved ? item.answer : "";
    focusWord.append(item.start.slice(before), gap, item.end.slice(0, after));
    phrase.replaceChildren(item.start.slice(0, before), focusWord, item.end.slice(after));
    if (resolved) phrase.removeAttribute("aria-label");
    else phrase.setAttribute("aria-label", `${item.start} [пропуск] ${item.end}`);
  }

  function showQuestion(item, moveFocus) {
    question.hidden = !item;
    question.classList.remove("answered");
    byId("completed").hidden = Boolean(item);
    feedback.hidden = true;
    feedback.classList.remove("with-illustration");
    illustration.hidden = true;
    illustration.replaceChildren();
    for (const button of modeButtons) {
      button.setAttribute("aria-pressed", String(trainer.mode === button.dataset.mode));
    }
    if (!item) {
      if (moveFocus) byId("completed-title").focus();
      return;
    }
    showPhrase(item, false);
    letterButtons.forEach((button, index) => {
      const letter = item.options[index];
      button.dataset.letter = letter;
      button.querySelector(".letter-label").textContent = letter.toUpperCase();
      button.disabled = false;
      button.classList.remove("is-correct", "is-wrong");
    });
    if (moveFocus) phrase.focus();
  }

  function showIllustration(item) {
    const fullPhrase = item.start + item.answer + item.end;
    const asset = artwork.cards[item.group]?.[fullPhrase];
    if (!asset) return;
    const [filename, scene] = asset;
    const image = document.createElement("img");
    image.alt = artwork.scenes[scene];
    image.width = 320;
    image.height = 320;
    image.decoding = "async";
    image.addEventListener("load", () => {
      if (image.parentElement !== illustration) return;
      illustration.hidden = false;
      feedback.classList.add("with-illustration");
    }, { once: true });
    image.addEventListener("error", () => image.remove(), { once: true });
    illustration.append(image);
    image.src = `images/${filename}.webp`;
  }

  function choose(letter) {
    const result = trainer.answer(letter);
    if (!result) return;
    const { item, correct, streak } = result;
    const group = groups.get(item.group);
    showPhrase(item, true);
    for (const button of letterButtons) {
      const buttonLetter = button.dataset.letter;
      button.disabled = true;
      button.classList.toggle("is-correct", buttonLetter === item.answer);
      button.classList.toggle("is-wrong", !correct && buttonLetter === letter);
    }
    feedback.classList.toggle("is-wrong", !correct);
    byId("result-title").textContent = correct ? "Верно!" : `Правильная буква — ${item.answer.toUpperCase()}`;
    byId("explanation").textContent = item.explanation;
    const type = { exception: "Исключение", regular: "Чередование", similar: "Созвучный корень" }[item.kind];
    const status = streak === SERIES_LENGTH ? `Изучено · ${streak}/${SERIES_LENGTH}` : `Серия ${streak}/${SERIES_LENGTH}`;
    byId("result-group").textContent = `${type} · ${group.label} · ${status}`;
    feedback.hidden = false;
    question.classList.add("answered");
    showIllustration(item);
    save();
    updateProgress();
    nextButton.focus({ preventScroll: true });
  }

  function changeMode(mode, moveFocus = false) {
    if (trainer.mode === mode) return;
    showQuestion(trainer.setMode(mode), moveFocus || trainer.count() === 0);
    save();
    updateProgress();
  }

  function reportTransfer(message, error = false) {
    transferStatus.hidden = false;
    transferStatus.classList.toggle("is-error", error);
    transferStatus.textContent = message;
  }

  function exportProgress() {
    const data = {
      format: PROGRESS_FORMAT,
      version: PROGRESS_VERSION,
      progress: trainer.snapshot(),
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const download = document.createElement("a");
    download.href = url;
    download.download = "progress-glasnye-v-korne.json";
    document.body.append(download);
    download.click();
    download.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    reportTransfer("Скачивание файла прогресса началось.");
  }

  function restoreProgress(imported) {
    trainer = imported;
    showQuestion(trainer.next(), false);
    save();
    updateProgress();
    reportTransfer("Прогресс загружен.");
  }

  async function importProgress() {
    const file = fileInput.files[0];
    fileInput.value = "";
    if (!file) return;
    importButton.disabled = true;
    try {
      const progress = readProgressFile(await file.text(), groups);
      const imported = createTrainer(bank, progress);
      const wouldReplace = bank.groups.some(({ id }) => trainer.streak(id) > 0 && imported.streak(id) !== trainer.streak(id));
      if (wouldReplace) {
        pendingImport = imported;
        importDialog.returnValue = "";
        importDialog.showModal();
      } else {
        restoreProgress(imported);
      }
    } catch (error) {
      const message = error instanceof SyntaxError ? "Не удалось прочитать файл JSON." : error.message;
      reportTransfer(message, true);
    } finally {
      importButton.disabled = false;
    }
  }

  byId("export-progress").addEventListener("click", exportProgress);
  importButton.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", importProgress);
  importDialog.addEventListener("submit", event => {
    if (event.submitter?.value === "replace" && pendingImport) restoreProgress(pendingImport);
    pendingImport = null;
  });
  importDialog.addEventListener("close", () => {
    if (importDialog.open) return;
    pendingImport = null;
    importButton.focus();
  });

  for (const button of modeButtons) {
    button.addEventListener("click", () => changeMode(button.dataset.mode));
  }
  for (const button of letterButtons) {
    button.addEventListener("click", () => choose(button.dataset.letter));
  }
  nextButton.addEventListener("click", () => showQuestion(trainer.next(), true));
  byId("repeat").addEventListener("click", () => changeMode(ALL, true));

  document.addEventListener("keydown", event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.repeat || question.hidden || importDialog.open) return;
    if (!feedback.hidden) return;
    const index = ["1", "2"].indexOf(event.key);
    if (index < 0) return;
    event.preventDefault();
    choose(letterButtons[index].dataset.letter);
  });

  showQuestion(trainer.next(), false);
  save();
  updateProgress();
}

if (typeof document !== "undefined") {
  const artwork = typeof TRAINING_ILLUSTRATIONS === "undefined"
    ? { cards: {}, scenes: {} }
    : TRAINING_ILLUSTRATIONS;
  initialiseTrainer(TRAINING_BANK, artwork);
}
