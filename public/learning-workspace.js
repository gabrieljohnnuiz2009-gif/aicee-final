"use strict";

(() => {
    const dialog = document.getElementById("learning-workspace");
    const content = document.getElementById("learning-workspace-content");
    const status = document.getElementById("learning-workspace-status");
    let screenNumber = 0;
    let timer;
    let role;

    function element(tag, text, parent, className) {
        const node = document.createElement(tag);
        if (text) node.textContent = text;
        if (className) node.className = className;
        if (parent) parent.append(node);
        return node;
    }

    function button(label, parent, action, className = "learning-action") {
        const node = element("button", label, parent, className);
        node.type = "button";
        node.addEventListener("click", async () => {
            const currentScreen = screenNumber;
            node.disabled = true;
            try {
                await action();
            } catch (error) {
                if (currentScreen === screenNumber) setStatus(error.message, true);
            } finally {
                node.disabled = false;
            }
        });
        return node;
    }

    function field(parent, name, label, options = {}) {
        const wrapper = element("label", "", parent, "learning-label");
        element("span", label, wrapper);
        const node = element(options.choices ? "select" : options.type === "textarea" ? "textarea" : "input", "", wrapper);
        if (node.tagName === "INPUT") node.type = options.type || "text";
        node.name = name;
        node.required = options.required !== false;
        if (options.min != null) node.min = options.min;
        if (options.max != null) node.max = options.max;
        if (options.maxlength != null) node.maxLength = options.maxlength;
        options.choices?.forEach(([value, title]) => {
            const item = element("option", title, node);
            item.value = value;
        });
        if (options.value != null) node.value = options.value;
        return node;
    }

    function editor(parent, label, action) {
        const form = element("form", "", parent, "learning-card learning-form");
        form.addEventListener("submit", async event => {
            event.preventDefault();
            const currentScreen = screenNumber;
            submit.disabled = true;
            try {
                await action(Object.fromEntries(new FormData(form)), form, currentScreen);
            } catch (error) {
                if (currentScreen === screenNumber) setStatus(error.message, true);
            } finally {
                submit.disabled = false;
            }
        });
        const submit = element("button", label, null, "learning-action learning-primary");
        submit.type = "submit";
        return { form, finish: () => form.append(submit) };
    }

    function card(parent, title, detail) {
        const section = element("section", "", parent, "learning-card");
        element("h3", title, section);
        if (detail) element("p", detail, section, "learning-muted");
        return section;
    }

    function setStatus(message, error = false) {
        status.textContent = message;
        status.classList.toggle("learning-error", error);
    }

    async function api(path, method = "GET", data) {
        const options = { method };
        if (data instanceof FormData) {
            options.body = data;
        } else if (data !== undefined) {
            options.headers = { "Content-Type": "application/json" };
            options.body = JSON.stringify(data);
        }
        const response = await fetch("/api/learning" + path, options);
        const result = await response.json().catch(() => null);
        if (!response.ok || !result) throw new Error(result?.message || "This action could not be completed (" + response.status + ").");
        return result;
    }

    function dateText(date) {
        return new Date(date).toLocaleString();
    }

    function today() {
        const date = new Date();
        return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    }

    function downloadText(filename, value) {
        const url = URL.createObjectURL(new Blob([value], { type: "text/plain;charset=utf-8" }));
        const link = element("a", "");
        link.href = url;
        link.download = filename;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function renderItems(parent, items, refresh) {
        if (!items.length) element("p", "Nothing saved here yet.", parent, "learning-muted");
        for (const item of items) {
            const section = card(parent, item.title, item.kind === "annotation" ? "PDF page " + item.content.page : "");
            if (item.content.excerpt) element("blockquote", item.content.excerpt, section);
            if (item.kind === "image" && /^data:image\/jpeg;base64,/.test(item.content.image || "")) {
                const image = element("img", "", section, "learning-bookmarked-image");
                image.src = item.content.image;
                image.alt = item.title;
            }
            if (item.content.text) element("p", item.content.text, section, "learning-preserve");
            if (Array.isArray(item.content.criteria)) {
                const list = element("ol", "", section, "learning-steps");
                for (const criterion of item.content.criteria) {
                    element("li", criterion.label + " · " + criterion.points + " points\n" + criterion.description, list);
                }
                element("p", "Total possible points: " + item.content.criteria.reduce((sum, item) => sum + item.points, 0), section);
                button("Download rubric", section, () => downloadText("AIcee-rubric.txt", item.title + "\n\n" + list.innerText));
            }
            if (item.content.minutes && item.kind === "focus") element("p", item.content.minutes + " minute focus session", section);
            if (item.kind === "plan") {
                const days = Math.round((Date.parse(item.content.examDate) - Date.parse(today())) / 86400000);
                element("p", (days >= 0 ? days + " days until exam" : "Exam date passed") + " · " + item.content.minutes + " minutes per session", section, "learning-muted");
                item.content.tasks.forEach((task, index) => {
                    const row = element("label", "", section, "learning-check");
                    const checkbox = element("input", "", row);
                    checkbox.type = "checkbox";
                    checkbox.checked = task.done;
                    element("span", task.date + " · " + task.topics.join(", "), row);
                    checkbox.onchange = async () => {
                        checkbox.disabled = true;
                        try {
                            await api("/plans/" + item.id, "PATCH", { index, done: checkbox.checked });
                            setStatus("Study task saved.");
                        } catch (error) {
                            checkbox.checked = !checkbox.checked;
                            setStatus(error.message, true);
                        } finally {
                            checkbox.disabled = false;
                        }
                    };
                });
            }
            button("Delete saved item", section, async () => {
                if (!window.confirm("Delete this saved item?")) return;
                await api("/items/" + item.id, "DELETE");
                await refresh();
            });
        }
    }

    async function renderToday(parent, active) {
        const [{ items }, { chats }] = await Promise.all([api("/items"), api("/sources")]);
        if (!active()) return;
        const replay = card(parent, "Continue studying", chats.length ? (chats[0].title || "Your recent AIcee chat") : "Start with an AIcee chat or make a study plan.");
        button(chats.length ? "Resume latest chat" : "Open Study Assistant", replay, async () => {
            await openAIAssistant();
            if (chats.length) await selectConversation(Number(chats[0].id));
        }, "learning-action learning-primary");
        const { form, finish } = editor(parent, "Create review schedule", async (values, _, screen) => {
            await api("/items", "POST", { ...values, kind: "plan", startDate: today() });
            if (screen === screenNumber) await showTab("Today");
        });
        element("h3", "Plan for an exam", form);
        field(form, "title", "Exam or subject", { maxlength: 180 });
        field(form, "examDate", "Exam date", { type: "date", min: today() });
        field(form, "minutes", "Minutes available per session", { type: "number", value: 25, min: 10, max: 180 });
        field(form, "topics", "Review topics (one per line)", { type: "textarea", maxlength: 1200 });
        finish();
        renderItems(parent, items.filter(item => item.kind === "plan"), () => showTab("Today"));
    }

    async function renderPractice(parent, active, context) {
        const [{ topics }, { mistakes }] = await Promise.all([api("/topics"), api("/mistakes")]);
        if (!active()) return;
        const game = context?.game;
        let cleared = 0;
        let gameLives = 3;
        let clearedQuestions = [];
        const area = card(parent, game || "Adaptive practice", game
            ? "Clear three challenges in this topic. A missed question shows feedback and lets you try a different one."
            : "Start by choosing a topic. Each answer helps set the difficulty of the next question.");
        const progress = game ? element("p", "0 of 3 cleared", area, "learning-game-progress") : null;
        const questionPanel = element("div", "", area, "learning-form");

        async function next(topic, exclude) {
            const result = await api("/practice", "POST", { subject: topic.subject, topic: topic.topic, exclude, clearedQuestions });
            if (!active()) return;
            questionPanel.replaceChildren();
            const question = result.question;
            const { form, finish } = editor(questionPanel, "Check my answer", async values => {
                const grade = await api("/practice/" + result.attempt + "/answer", "POST", {
                    choice: Number(values.choice), confidence: Number(values.confidence)
                });
                if (!active()) return;
                form.replaceChildren();
                const solved = Boolean(Number(grade.solved));
                if (progress && solved) {
                    cleared++;
                    clearedQuestions.push(question.id);
                    progress.textContent = cleared === 3 ? "Challenge complete" : cleared + " of 3 cleared";
                    progress.classList.remove("learning-progress-gain");
                    void progress.offsetWidth;
                    progress.classList.add("learning-progress-gain");
                } else if (progress && game === "Boss Battle") {
                    gameLives--;
                    progress.textContent = gameLives ? "Shield " + gameLives + " / 3 · boss health " + (3 - cleared) + " / 3" : "Your shield broke. Review the answer and start another battle.";
                } else if (progress) {
                    progress.textContent = "Room " + (cleared + 1) + " is locked. Read AIcee's feedback and try a different puzzle.";
                }
                element("h3", solved ? "Solved solo" : "Needs review", form);
                element("p", "Correct answer: " + question.choices[grade.correct], form);
                element("p", grade.explanation, form);
                if (cleared < 3 && gameLives > 0) button(game === "Escape Room Review" && solved ? "Enter the next room" : "Next question on this topic", form, () => next(topic, question.id), "learning-action learning-primary");
                if (game) button("Return to Games", form, () => showTab("Games"));
                else button("Refresh Mistake Notebook", form, () => showTab("Practice"));
            });
            const choices = element("fieldset", "", form);
            element("legend", question.prompt, choices);
            question.choices.forEach((choice, index) => {
                const label = element("label", "", choices, "learning-check");
                const radio = element("input", "", label);
                radio.type = "radio";
                radio.name = "choice";
                radio.value = index;
                radio.required = true;
                element("span", choice, label);
            });
            field(form, "confidence", "How sure are you?", { choices: [["", "Choose confidence"], ["1", "Hula lang"], ["2", "Medyo sure"], ["3", "Sure ako"]] });
            finish();
            questionPanel.scrollIntoView({ block: "nearest" });
        }

        if (topics.length) {
            const { form, finish } = editor(area, "Start independent question", values => {
                cleared = 0;
                clearedQuestions = [];
                gameLives = 3;
                if (progress) progress.textContent = game === "Boss Battle" ? "Shield 3 / 3 · boss health 3 / 3" : "Room 1 of 3";
                return next(topics[Number(values.topic)], context?.exclude);
            });
            const topicField = field(form, "topic", "Topic", { choices: topics.map((topic, index) => [index, topic.subject + " · " + topic.topic + " (" + topic.questions + ")"]) });
            const selected = topics.findIndex(topic => topic.subject === context?.subject && topic.topic === context?.topic);
            if (selected >= 0) topicField.value = selected;
            finish();
        } else {
            element("p", "Your teacher has not published practice questions for your section yet.", area, "learning-muted");
        }
        const notebook = card(parent, "Mistake Notebook", "Recent incorrect answers from your section practice.");
        if (!mistakes.length) element("p", "No incorrect answers saved yet.", notebook, "learning-muted");
        for (const mistake of mistakes) {
            const entry = card(notebook, mistake.prompt, mistake.subject + " · " + mistake.topic);
            element("p", "You chose: " + mistake.choices[mistake.choice], entry);
            element("p", "Correct: " + mistake.choices[mistake.correct], entry);
            element("p", mistake.explanation, entry);
            button("Try a similar question", entry, () => next(mistake, mistake.id));
        }
    }

    function sourceChoices(sources, includeEmpty = false) {
        const options = [
            ...sources.modules.map(module => ["module:" + module.id, "PDF · " + module.title]),
            ...sources.chats.map(chat => ["chat:" + chat.id, "Chat · " + (chat.title || "Untitled chat")])
        ];
        return includeEmpty ? [["", "No source selected"], ...options] : options;
    }

    async function renderCards(parent, active) {
        const [{ cards }, sources] = await Promise.all([api("/flashcards"), api("/sources")]);
        if (!active()) return;
        const choices = sourceChoices(sources);
        if (choices.length) {
            const { form, finish } = editor(parent, "Generate flashcards", async ({ selection }, _, screen) => {
                const [source, sourceId] = selection.split(":");
                setStatus("Generating flashcards…");
                await api("/flashcards", "POST", { source, sourceId });
                if (screen === screenNumber) await showTab("Flashcards");
            });
            field(form, "selection", "Create cards from", { choices });
            finish();
        }
        if (!cards.length) element("p", "There are no flashcards yet. Start a chat or use an assigned PDF to generate a deck.", parent, "learning-muted");
        for (const item of cards) {
            const section = card(parent, item.front, item.is_due ? "Ready for review" : "Next review: " + dateText(item.due_at));
            const answer = element("p", item.back, section, "learning-preserve");
            answer.hidden = true;
            const actions = element("div", "", section, "learning-actions");
            actions.hidden = true;
            button("Reveal answer", section, () => {
                answer.hidden = !answer.hidden;
                actions.hidden = answer.hidden;
            });
            if (item.is_due) {
                for (const [recalled, label] of [[false, "Review again"], [true, "Got it"]]) {
                    button(label, actions, async () => {
                        await api("/flashcards/" + item.id + "/review", "POST", { recalled });
                        if (active()) await showTab("Flashcards");
                    });
                }
            }
        }
    }

    async function renderLibrary(parent, active) {
        const [{ items }, sources, { cards }, { mistakes }] = await Promise.all([api("/items"), api("/sources"), api("/flashcards"), api("/mistakes")]);
        if (!active()) return;
        const { form, finish } = editor(parent, "Save private PDF note", async (values, _, screen) => {
            await api("/items", "POST", { ...values, kind: "annotation" });
            if (screen === screenNumber) await showTab("Library");
        });
        const moduleField = field(form, "moduleId", "Assigned PDF", { choices: sources.modules.map(item => [item.id, item.title]) });
        field(form, "title", "Note title", { maxlength: 180 });
        const pageField = field(form, "page", "Page", { type: "number", min: 1, max: 5000 });
        const excerptField = field(form, "excerpt", "Selected excerpt", { type: "textarea", required: false, maxlength: 1000 });
        field(form, "text", "Your note", { type: "textarea", maxlength: 2000, required: false });
        if (sources.modules.length) {
            const reader = element("div", "", form, "learning-form");
            button("Read PDF text and highlight", form, async () => {
                const id = moduleField.value;
                const { pages } = await api("/modules/" + id + "/pages");
                if (!active() || id !== moduleField.value) return;
                reader.replaceChildren();
                const select = field(reader, "previewPage", "Read page", { choices: pages.map(page => [page.page, "Page " + page.page]) });
                const passage = element("p", "", reader, "learning-pdf-passage");
                let savedSelection = "";
                function display() {
                    const current = pages.find(page => page.page === Number(select.value));
                    if (!current) return;
                    pageField.value = current.page;
                    excerptField.value = "";
                    savedSelection = "";
                    const match = items.find(item => item.kind === "annotation" && Number(item.content.moduleId) === Number(id) &&
                        item.content.page === current.page && item.content.excerpt && current.text.includes(item.content.excerpt));
                    passage.replaceChildren();
                    if (match) {
                        const start = current.text.indexOf(match.content.excerpt);
                        passage.append(document.createTextNode(current.text.slice(0, start)), element("mark", match.content.excerpt),
                            document.createTextNode(current.text.slice(start + match.content.excerpt.length)));
                    } else passage.textContent = current.text;
                }
                passage.addEventListener("mouseup", capture);
                passage.addEventListener("keyup", capture);
                function capture() {
                    const selection = window.getSelection();
                    if (passage.contains(selection.anchorNode) && passage.contains(selection.focusNode)) {
                        savedSelection = selection.toString().trim().slice(0, 1000);
                    }
                }
                select.onchange = display;
                display();
                button("Use selected text in this note", reader, () => {
                    if (!savedSelection) throw new Error("Select text inside the displayed page first.");
                    excerptField.value = savedSelection;
                    excerptField.focus();
                });
                button("Ask AIcee about selected text", reader, () => {
                    if (!savedSelection) throw new Error("Select an excerpt before opening Tutor.");
                    if (!enabledStudentFeatures.tutor) throw new Error("Tutor tools are disabled for your section.");
                    return showTab("Tutor", { moduleId: id, excerpt: savedSelection });
                });
            });
            moduleField.addEventListener("change", () => {
                reader.replaceChildren();
                excerptField.value = "";
            });
            finish();
        }
        else form.hidden = true;

        if (sources.chats.length) {
            const section = card(parent, "Save a lesson from chat");
            const selector = field(section, "conversation", "Choose a chat", { choices: sources.chats.map(item => [item.id, item.title || "Untitled chat"]) });
            const messages = element("div", "", section);
            button("Browse AIcee replies", section, async () => {
                const data = await api("/chat/" + selector.value + "/messages");
                if (!active()) return;
                messages.replaceChildren();
                if (!data.messages.length) element("p", "This chat has no AIcee replies to save yet.", messages);
                for (const message of data.messages) {
                    const reply = card(messages, message.preview || "AIcee reply");
                    button("Save reply", reply, async () => {
                        await api("/items", "POST", { kind: "bookmark", title: selector.selectedOptions[0].textContent, messageId: message.id });
                        if (active()) await showTab("Library");
                    });
                }
            });
        }
        const saved = items.filter(item => ["bookmark", "annotation", "image"].includes(item.kind));
        button("Download offline review pack", parent, () => {
            const notes = saved.map(item => item.title + "\n" + [item.content.excerpt, item.content.text].filter(Boolean).join("\n"));
            const deck = cards.map(item => item.front + "\nAnswer: " + item.back);
            const practice = mistakes.map(item => item.prompt + "\n" + item.choices.join("\n"));
            const keys = mistakes.map((item, index) => (index + 1) + ". " + item.choices[item.correct] + " — " + item.explanation);
            downloadText("AIcee-offline-review.txt", ["AICEE REVIEW PACK", "SAVED NOTES", ...notes, "FLASHCARDS", ...deck, "PRACTICE", ...practice, "ANSWER KEY", ...keys].join("\n\n"));
        }, "learning-action learning-primary");
        renderItems(parent, saved, () => showTab("Library"));
    }

    async function renderFocus(parent, active) {
        const { items } = await api("/items");
        if (!active()) return;
        const { form, finish } = editor(parent, "Start timer", ({ goal, minutes }) => {
            clearInterval(timer);
            const end = Date.now() + Number(minutes) * 60000;
            session.replaceChildren();
            const clock = element("strong", "", session, "learning-clock");
            function tick() {
                const seconds = Math.max(0, Math.ceil((end - Date.now()) / 1000));
                clock.textContent = Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
                if (!seconds) {
                    clearInterval(timer);
                    setStatus("Focus session complete. Save a recap below.");
                }
            }
            timer = setInterval(tick, 250);
            tick();
            const completion = editor(session, "Save session recap", async values => {
                const elapsed = Math.max(1, Math.floor(Number(minutes) - Math.max(0, end - Date.now()) / 60000));
                await api("/items", "POST", { kind: "focus", title: goal, minutes: elapsed, text: values.recap });
                if (active()) await showTab("Focus");
            });
            field(completion.form, "recap", "What did you finish?", { type: "textarea", required: false, maxlength: 1500 });
            completion.finish();
            button("Cancel timer", session, () => { clearInterval(timer); session.replaceChildren(); });
        });
        field(form, "goal", "Focus goal", { maxlength: 180 });
        field(form, "minutes", "Minutes", { type: "number", min: 1, max: 120, value: 25 });
        finish();
        const session = element("div", "", parent);
        renderItems(parent, items.filter(item => item.kind === "focus"), () => showTab("Focus"));
    }

    async function renderTutor(parent, active, context) {
        const sources = await api("/sources");
        if (!active()) return;
        const result = element("div", "", null);
        const { form, finish } = editor(parent, "Ask AIcee", async (values, submitted, screen) => {
            const [source, sourceId] = values.selection.split(":");
            setStatus("Preparing guidance…");
            let data;
            const attachment = submitted.elements.file.files[0];
            if (values.mode === "check-work" && attachment) {
                const upload = new FormData();
                upload.append("file", attachment);
                upload.append("language", values.language);
                upload.append("text", values.text);
                data = await api("/tutor/work", "POST", upload);
            } else data = await api("/tutor", "POST", { ...values, source, sourceId, file: undefined });
            if (screen !== screenNumber) return;
            result.replaceChildren();
            const response = card(result, "AIcee guidance");
            if (data.reply) element("p", data.reply, response, "learning-preserve");
            if (data.steps.length && values.mode === "whiteboard") {
                response.classList.add("learning-whiteboard");
                const step = element("article", "", response, "learning-board-step");
                const indexLabel = element("p", "", step, "learning-muted");
                const stepContent = element("p", "", step, "learning-preserve");
                const controls = element("div", "", response, "learning-actions");
                let index = 0;
                const previous = element("button", "Previous step", controls, "learning-action");
                const next = element("button", "Next step", controls, "learning-action");
                previous.type = next.type = "button";
                previous.onclick = () => render(index - 1);
                next.onclick = () => render(index + 1);
                function render(position) {
                    index = Math.max(0, Math.min(data.steps.length - 1, position));
                    indexLabel.textContent = "Step " + (index + 1) + " of " + data.steps.length;
                    stepContent.textContent = data.steps[index];
                    previous.disabled = index === 0;
                    next.disabled = index === data.steps.length - 1;
                }
                step.setAttribute("aria-live", "polite");
                render(0);
            } else if (data.steps.length) {
                const list = element("ol", "", response, "learning-steps");
                data.steps.forEach(step => element("li", step, list));
            }
            if (data.reference) element("blockquote", "Page " + data.reference.page + " · " + data.reference.quote, response);
            else if (source === "module") element("p", "No exact page excerpt was verified for this response.", response, "learning-muted");
            setStatus("");
        });
        const source = field(form, "selection", "Source", { choices: sourceChoices(sources, true), required: false });
        if (context?.conversation) source.value = "chat:" + context.conversation;
        if (context?.moduleId) source.value = "module:" + context.moduleId;
        const mode = field(form, "mode", "Tutoring tool", { choices: [
            ["simpler", "Explain it more simply"], ["analogy", "Use an analogy"], ["check-work", "Check my work"],
            ["teach-back", "Teach it back"], ["hint", "Hint ladder"], ["excerpt", "Ask about a PDF excerpt"],
            ["whiteboard", "Whiteboard steps"], ["oral-review", "Oral recitation feedback"], ["recap", "Study session recap"]
        ] });
        if (context?.excerpt) mode.value = "excerpt";
        field(form, "language", "Reply language", { choices: ["English", "Filipino", "Taglish"].map(value => [value, value]) });
        field(form, "hintLevel", "Hint level (used in Hint Ladder)", { choices: [[1, "1 · Small clue"], [2, "2 · More focused"], [3, "3 · Next step"]] });
        const input = field(form, "text", "Question, excerpt, work, or your own explanation", { type: "textarea", maxlength: 4000, required: false });
        if (context?.excerpt) input.value = context.excerpt;
        input.id = "learning-recite-text";
        const file = field(form, "file", "Upload an example for Check My Work (up to 8 MB)", { type: "file", required: false });
        file.accept = ".pdf,.docx,.txt,.png,.jpg,.jpeg,.webp";
        const updateFile = () => { file.parentElement.hidden = mode.value !== "check-work"; };
        mode.addEventListener("change", updateFile);
        updateFile();
        const voiceStatus = element("p", "", form, "learning-muted");
        voiceStatus.id = "learning-recite-status";
        const record = button("Record or stop answer", form, () => toggleAiceeVoiceInput(input.id, voiceStatus.id, record));
        finish();
        parent.append(result);
    }

    async function renderCalendar(parent, active) {
        const { events } = await api("/calendar");
        if (!active()) return;
        if (!events.length) element("p", "No upcoming or recent assignments.", parent, "learning-muted");
        events.forEach(event => card(parent, event.title, dateText(event.due_date)));
    }

    async function renderCollections(parent, active) {
        const { items } = await api("/collections");
        if (!active()) return;
        if (role === "teacher") {
            const [sectionsResponse, sources, calendar] = await Promise.all([
                fetch("/sections?teacher_id=" + currentUser.id).then(response => response.json()),
                api("/sources"), api("/calendar")
            ]);
            if (!active()) return;
            const sections = Array.isArray(sectionsResponse) ? sectionsResponse : sectionsResponse.sections || [];
            if (sections.length && sources.modules.length && calendar.events.length) {
                const { form, finish } = editor(parent, "Publish lesson collection", async (values, _, screen) => {
                    await api("/collections", "POST", values);
                    if (screen === screenNumber) await showTab("Collections");
                });
                field(form, "title", "Collection title", { maxlength: 180 });
                field(form, "section", "Section", { choices: sections.map(item => [item.id, item.section_name]) });
                field(form, "module", "Module assigned to that section", { choices: sources.modules.map(item => [item.id, item.title]) });
                field(form, "assignment", "Activity assigned to that section", { choices: calendar.events.map(item => [item.id, item.title]) });
                field(form, "subject", "Published practice subject", { maxlength: 100 });
                field(form, "topic", "Published practice topic", { maxlength: 100 });
                field(form, "review", "Review guide", { type: "textarea", maxlength: 4000 });
                finish();
            } else element("p", "Create a section assignment and upload a module before publishing a collection.", parent);
        }
        if (!items.length) element("p", "No published lesson collections yet.", parent);
        for (const item of items) {
            const section = card(parent, item.title, item.section_name + " · " + item.subject);
            element("p", item.review, section, "learning-preserve");
            button("Download module: " + item.module_title, section, () => viewModule(Number(item.module_id)));
            button("Open activity: " + item.assignment_title, section, async () => {
                await navigateTo("assignments");
            });
            if (role === "student") button("Practice " + item.topic, section, () => showTab("Practice", item));
            else button("Unpublish collection", section, async () => {
                if (!window.confirm("Unpublish this collection?")) return;
                await api("/collections/" + item.id, "DELETE");
                if (active()) await showTab("Collections");
            });
        }
    }

    async function renderRubrics(parent, active) {
        const { items } = await api("/items");
        if (!active()) return;
        const { form, finish } = editor(parent, "Save rubric", async (values, _, screen) => {
            const criteria = fields.map((__, index) => ({
                label: values["criterion-" + index], points: values["points-" + index], description: values["description-" + index]
            })).filter(item => item.label);
            await api("/items", "POST", { kind: "rubric", title: values.title, criteria });
            if (screen === screenNumber) await showTab("Rubrics");
        });
        field(form, "title", "Rubric title", { maxlength: 180 });
        const fields = [];
        const criteriaPanel = element("div", "", form, "learning-form");
        function addCriterion() {
            const index = fields.length;
            if (index >= 12) return;
            const row = card(criteriaPanel, "Criterion " + (index + 1));
            fields.push(row);
            field(row, "criterion-" + index, "Criterion name", { maxlength: 100 });
            field(row, "points-" + index, "Points", { type: "number", min: 1, max: 100, value: 10 });
            field(row, "description-" + index, "What does a good response show?", { type: "textarea", maxlength: 400, required: false });
        }
        addCriterion();
        button("Add criterion", form, addCriterion);
        finish();
        renderItems(parent, items.filter(item => item.kind === "rubric"), () => showTab("Rubrics"));
    }

    function renderDemo(parent) {
        const lesson = card(parent, "Demo classroom", "This practice space uses fictional records and resets on exit.");
        const log = card(parent, "Sample gradebook", "Try grading an assignment to see how the class average changes.");
        const students = [
            { name: "Alex (sample)", points: 8 }, { name: "Jordan (sample)", points: 6 }, { name: "Sam (sample)", points: 9 }
        ];
        const average = element("p", "", log);
        function update() {
            average.textContent = "Class average: " + (students.reduce((sum, item) => sum + item.points, 0) / students.length).toFixed(1) + " / 10";
        }
        for (const sample of students) {
            const { form, finish } = editor(log, "Save demo grade", values => {
                sample.points = Number(values.points);
                update();
                setStatus("Sample grade saved in this demo.");
            });
            field(form, "points", sample.name, { type: "number", value: sample.points, min: 0, max: 10 });
            finish();
        }
        button("Reset sample class", lesson, () => showTab("Demo Classroom"));
        update();
    }

    async function renderBank(parent, active) {
        const [data, sources, sectionResponse] = await Promise.all([
            api("/teacher/questions"), api("/sources"), fetch("/sections?teacher_id=" + currentUser.id).then(response => response.json())
        ]);
        if (!active()) return;
        const sections = Array.isArray(sectionResponse) ? sectionResponse : sectionResponse.sections || [];
        if (!sections.length) {
            element("p", "An assigned section is needed to publish questions.", parent, "learning-muted");
            return;
        }
        const { form, finish } = editor(parent, "Save unpublished question", async ({ a, b, c, d, ...values }, _, screen) => {
            await api("/teacher/questions", "POST", { ...values, choices: [a, b, c, d] });
            if (screen === screenNumber) await showTab("Question Bank");
        });
        element("h3", "Prepare a question", form);
        field(form, "sectionId", "Section", { choices: sections.map(section => [section.id, section.section_name]) });
        field(form, "subject", "Subject", { maxlength: 100 });
        const topic = field(form, "topic", "Topic", { maxlength: 100 });
        field(form, "prerequisite", "Prerequisite topic (optional)", { maxlength: 100, required: false });
        const prompt = field(form, "prompt", "Question", { type: "textarea", maxlength: 1200 });
        const choices = ["a", "b", "c", "d"].map(value => field(form, value, "Choice " + value.toUpperCase(), { maxlength: 400 }));
        const difficulty = field(form, "difficulty", "Difficulty", { choices: [[1, "Guided"], [2, "Standard"], [3, "Challenge"]] });
        const correct = field(form, "correct", "Correct answer", { choices: [[0, "A"], [1, "B"], [2, "C"], [3, "D"]] });
        const explanation = field(form, "explanation", "Explanation", { type: "textarea", maxlength: 1200 });
        finish();
        if (sources.modules.length) {
            const drafts = card(parent, "Generate drafts from a PDF", "Pick a generated question to fill the editor. Review it before saving and publishing.");
            const source = field(drafts, "moduleId", "Your module", { choices: sources.modules.map(item => [item.id, item.title]) });
            const results = element("div", "", drafts, "learning-actions");
            button("Generate drafts", drafts, async () => {
                setStatus("Reading the PDF and drafting questions…");
                const generated = await api("/teacher/draft", "POST", { moduleId: source.value, topic: topic.value });
                if (!active()) return;
                setStatus("Review a draft before publishing.");
                results.replaceChildren();
                for (const draft of generated.questions) {
                    button(draft.prompt, results, () => {
                        prompt.value = draft.prompt;
                        choices.forEach((input, index) => { input.value = draft.choices[index]; });
                        correct.value = draft.correct;
                        difficulty.value = draft.difficulty;
                        explanation.value = draft.explanation;
                        prompt.focus();
                    });
                }
            });
        }
        for (const question of data.questions) {
            const section = card(parent, question.prompt, [question.section_name, question.subject, question.topic, question.published ? "Published" : "Draft"].join(" · "));
            element("p", "Correct answer: " + question.choices[question.correct_choice], section);
            element("p", question.explanation, section);
            button(question.published ? "Unpublish" : "Publish", section, async () => {
                await api("/teacher/questions/" + question.id, "PATCH", { published: !question.published });
                if (active()) await showTab("Question Bank");
            });
        }
    }

    async function renderInsights(parent, active) {
        const { misconceptions, modules } = await api("/teacher/insights");
        if (!active()) return;
        const summary = card(parent, "Common incorrect choices", "Counts represent practice submissions. One learner may have submitted more than once.");
        if (!misconceptions.length) element("p", "No incorrect practice submissions yet.", summary);
        for (const item of misconceptions) {
            const row = card(summary, item.prompt, item.section_name + " · " + item.subject + " · " + item.topic);
            element("p", item.selections + " chose “" + item.choices[item.choice] + "”", row);
            button("Save reteach outline", row, async () => {
                await api("/items", "POST", { kind: "reteach", title: "Reteach: " + item.topic,
                    text: "Ask students to explain why they chose “" + item.choices[item.choice] +
                        "”. Model the concept with a different example, then give an independent exit question. Original prompt: " + item.prompt });
                if (active()) await showTab("Planning");
            });
        }
        const usage = card(parent, "Module usage", "Counts use existing progress records for sections you teach.");
        modules.forEach(item => card(usage, item.title, item.started + " started · " + item.completed + " completed"));
    }

    async function renderTeacherPlanning(parent, active) {
        const [{ items }, { modules }] = await Promise.all([api("/items"), api("/sources")]);
        if (!active()) return;
        const { form, finish } = editor(parent, "Save private draft", async (values, _, screen) => {
            await api("/items", "POST", values);
            if (screen === screenNumber) await showTab("Planning");
        });
        const kind = field(form, "kind", "Draft type", { choices: [["rubric", "Rubric"], ["collection", "Lesson collection outline"], ["worksheet", "Worksheet"], ["reteach", "Reteach plan"]] });
        const title = field(form, "title", "Title", { maxlength: 180 });
        const text = field(form, "text", "Draft content", { type: "textarea", maxlength: 12000 });
        finish();
        if (modules.length) {
            const drafts = editor(parent, "Draft three worksheet variants", async values => {
                setStatus("Reading the PDF and preparing worksheet variants…");
                const data = await api("/teacher/worksheets", "POST", values);
                if (!active()) return;
                worksheetResults.replaceChildren();
                for (const [variant, worksheet] of Object.entries(data.variants)) {
                    const sheet = card(worksheetResults, variant);
                    element("p", worksheet, sheet, "learning-preserve");
                    button("Edit and save as draft", sheet, () => {
                        kind.value = "worksheet";
                        title.value = values.topic + " · " + variant;
                        text.value = worksheet;
                        text.focus();
                    });
                }
                setStatus("Review the tasks and answer keys before sharing.");
            });
            field(drafts.form, "moduleId", "Your PDF", { choices: modules.map(module => [module.id, module.title]) });
            field(drafts.form, "topic", "Worksheet topic", { maxlength: 100 });
            drafts.finish();
        }
        const worksheetResults = element("div", "", parent, "learning-form");
        renderItems(parent, items, () => showTab("Planning"));
    }

    async function renderStatus(parent, active) {
        const current = await api("/status");
        if (!active()) return;
        card(parent, "Backend", current.backend);
        card(parent, "Database", current.database);
        card(parent, "AI provider", current.ai);
        card(parent, "Gmail authorization", current.email);
    }

    async function renderMap(parent, active) {
        const { topics } = await api("/topics");
        if (!active()) return;
        if (!topics.length) element("p", "Your map will appear when your teacher publishes questions.", parent);
        const subjects = new Map();
        for (const topic of topics) {
            if (!subjects.has(topic.subject)) subjects.set(topic.subject, card(parent, topic.subject));
            const title = topic.prerequisite ? topic.prerequisite + " → " + topic.topic : topic.topic;
            const row = card(subjects.get(topic.subject), title, topic.questions + " published questions");
            button("Practice topic", row, () => showTab("Practice", topic));
        }
    }

    function renderConceptMatch(parent, cards) {
        const section = card(parent, "Concept Match", "Choose the answer paired with each flashcard.");
        const deck = cards.filter((card, index) => cards.findIndex(item => item.back === card.back) === index).slice(0, 4);
        if (deck.length < 3) {
            element("p", "Generate at least three flashcards with different answers to play.", section);
            return;
        }
        const round = element("div", "", section);
        let index = 0;
        let score = 0;
        function display() {
            round.replaceChildren();
            if (index >= deck.length) {
                element("p", "Matched " + score + " of " + deck.length + " concepts.", round);
                button("Play again", round, () => { index = 0; score = 0; display(); });
                return;
            }
            const current = deck[index];
            element("strong", current.front, round);
            const choices = element("div", "", round, "learning-form");
            const shuffled = deck.map(item => ({ item, order: Math.random() })).sort((a, b) => a.order - b.order);
            shuffled.forEach(({ item }) => button(item.back, choices, () => {
                const solved = item.id === current.id;
                if (solved) score++;
                choices.replaceChildren();
                element("p", solved ? "Correct match." : "Correct match: " + current.back, choices);
                button("Next", choices, () => { index++; display(); });
            }));
        }
        button("Start matching", section, display);
    }

    function renderCodeDetective(parent) {
        const cases = [
            { prompt: "The loop must visit every index in names.", code: "for (let i = 0; i <= names.length; i++)", options: ["Change <= to <", "Start at index 1", "Make names.length negative"], correct: 0, feedback: "The last valid index is length − 1." },
            { prompt: "This function should return twice the input.", code: "function twice(n) { n * 2; }", options: ["Use n + 2", "Return n * 2", "Change the parameter name"], correct: 1, feedback: "The expression is calculated but discarded without return." },
            { prompt: "Adding the numeric inputs should produce 5.", code: "const result = '2' + '3';", options: ["Swap the strings", "Use additional quotation marks", "Convert both inputs with Number()"], correct: 2, feedback: "Adding two strings joins them. Convert each to a number first." }
        ];
        const section = card(parent, "Code Detective", "Read the snippet and choose the change that fixes it.");
        const panel = element("div", "", section, "learning-form");
        let index = 0;
        function display() {
            panel.replaceChildren();
            const current = cases[index];
            element("p", current.prompt, panel);
            element("code", current.code, panel);
            const actions = element("div", "", panel, "learning-form");
            current.options.forEach((choice, position) => button(choice, actions, () => {
                actions.replaceChildren();
                element("p", (position === current.correct ? "Correct. " : "Review this. ") + current.feedback, actions);
                button("Next case", actions, () => { index = (index + 1) % cases.length; display(); });
            }));
        }
        button("Open a case", section, display);
    }

    async function renderBuddy(parent, active) {
        let state = await api("/campus-buddy");
        if (!active()) return;
        const stage = element("section", "", parent, "buddy-playground");
        const bubble = element("p", "Hi! Drag me around the garden or tap me to chat.", stage, "buddy-speech");
        bubble.setAttribute("role", "status");
        const pet = element("button", "", stage, "buddy-avatar");
        pet.type = "button";
        pet.setAttribute("aria-label", "Buddy. Tap to talk, or use arrow keys to move.");
        pet.innerHTML = '<span class="buddy-body" aria-hidden="true"><span class="buddy-ear left"></span><span class="buddy-ear right"></span><span class="buddy-face"><span class="buddy-eyes"></span><span class="buddy-mouth"></span></span><span class="buddy-feet"></span><span class="buddy-leaf"></span></span>';
        const stats = card(parent, "Buddy care", "Drag with a mouse or your finger. Use the arrow keys when Buddy has keyboard focus.");
        const growth = element("p", "", stats);
        const meter = element("progress", "", stats);
        meter.setAttribute("aria-label", "Progress to Buddy's next stage");
        const positionKey = "aicee_buddy_position_" + currentUser.id;
        let x = 0.48;
        let y = 0.62;
        try {
            const saved = JSON.parse(localStorage.getItem(positionKey) || "null");
            if (Array.isArray(saved) && saved.every(Number.isFinite)) [x, y] = saved;
        } catch { /* Keep the initial position. */ }
        function place(left, top) {
            x = Math.max(0, Math.min(1, left));
            y = Math.max(0, Math.min(1, top));
            const bounds = stage.getBoundingClientRect();
            const inset = 12;
            pet.style.left = inset + Math.max(0, bounds.width - pet.offsetWidth - inset * 2) * x + "px";
            pet.style.top = 70 + Math.max(0, bounds.height - pet.offsetHeight - 84) * y + "px";
        }
        function remember() {
            try { localStorage.setItem(positionKey, JSON.stringify([x, y])); } catch { /* Position still works for this visit. */ }
        }
        const resize = new ResizeObserver(() => place(x, y));
        resize.observe(stage);
        buddyCleanup = () => resize.disconnect();
        let drag;
        let skipClick = false;
        pet.addEventListener("pointerdown", event => {
            if (!event.isPrimary || event.button !== 0) return;
            const start = pet.getBoundingClientRect();
            drag = { id: event.pointerId, x: event.clientX, y: event.clientY, dx: event.clientX - start.left, dy: event.clientY - start.top, moved: false };
            pet.setPointerCapture(event.pointerId);
        });
        pet.addEventListener("pointermove", event => {
            if (!drag || drag.id !== event.pointerId) return;
            drag.moved ||= Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 5;
            if (!drag.moved) return;
            const box = stage.getBoundingClientRect();
            place((event.clientX - box.left - drag.dx - 12) / Math.max(1, box.width - pet.offsetWidth - 24),
                (event.clientY - box.top - drag.dy - 70) / Math.max(1, box.height - pet.offsetHeight - 84));
        });
        pet.addEventListener("pointerup", () => {
            skipClick = Boolean(drag?.moved);
            if (skipClick) remember();
            drag = null;
        });
        pet.addEventListener("pointercancel", () => { drag = null; remember(); });
        let phrase = 0;
        const phrases = ["I’m glad you’re here!", "Let’s take a little study break.", "You can move me anywhere in the garden!", "One small step still counts."];
        pet.onclick = () => {
            if (skipClick) { skipClick = false; return; }
            bubble.textContent = phrases[phrase++ % phrases.length];
        };
        pet.addEventListener("keydown", event => {
            const movement = { ArrowLeft: [-.07, 0], ArrowRight: [.07, 0], ArrowUp: [0, -.07], ArrowDown: [0, .07] }[event.key];
            if (!movement) return;
            event.preventDefault();
            place(x + movement[0], y + movement[1]);
            remember();
        });
        const feed = element("button", "", stats, "learning-action learning-primary");
        feed.type = "button";
        function display() {
            stage.dataset.growth = state.stage.toLowerCase();
            growth.textContent = state.stage + " · " + state.feedings + " treats fed" +
                (state.target ? " · " + (state.target - state.feedings) + " until next stage" : " · Fully grown");
            meter.max = state.target || 18;
            meter.value = Math.min(state.feedings, meter.max);
            feed.disabled = state.remaining <= 0;
            feed.textContent = state.remaining > 0 ? "Feed Buddy (" + state.remaining + " left today)" : "Buddy is full for today";
            place(x, y);
        }
        feed.onclick = async () => {
            feed.disabled = true;
            const oldStage = state.stage;
            try {
                state = await api("/campus-buddy/feed", "POST");
                if (!active()) return;
                bubble.textContent = oldStage === state.stage ? "Yum! Thanks for the snack." : "Look, I grew! I’m a " + state.stage.toLowerCase() + " now.";
                pet.classList.remove("buddy-fed");
                void pet.offsetWidth;
                pet.classList.add("buddy-fed");
            } catch (error) {
                if (!active()) return;
                bubble.textContent = error.message;
                state = await api("/campus-buddy").catch(() => state);
            }
            if (active()) display();
        };
        display();
    }

    async function renderGames(parent, active) {
        const [buddy, { cards }, achievements] = await Promise.all([api("/buddy"), api("/flashcards"), api("/achievements")]);
        if (!active()) return;
        const stage = buddy.xp >= 75 ? "Companion" : buddy.xp >= 25 ? "Hatchling" : "Spark";
        const room = card(parent, "AIcee Buddy · " + stage, buddy.xp + " XP from independent practice and follow-ups");
        room.dataset.room = buddy.decoration;
        const mascot = element("img", "", room, "learning-buddy-icon");
        mascot.src = "/assets/aicee-logo.png";
        mascot.alt = "";
        const decor = field(room, "decoration", "Room style", { choices: Object.entries(buddy.unlocks).map(([name, xp]) => [name, name + (xp ? " · " + xp + " XP" : "")]), value: buddy.decoration });
        decor.value = buddy.decoration;
        for (const option of decor.options) option.disabled = buddy.xp < buddy.unlocks[option.value];
        button("Save room style", room, async () => {
            await api("/buddy", "PUT", { decoration: decor.value });
            if (active()) await showTab("Games");
        });
        const daily = card(parent, "Daily study quest", Math.min(Number(buddy.today), 3) + " of 3 different questions solved today (UTC)");
        button("Practice for today's quest", daily, () => showTab("Practice"));
        if (buddy.comeback) {
            const comeback = card(parent, "Comeback quest", buddy.comeback.subject + " · " + buddy.comeback.topic);
            button("Try this topic again", comeback, () => showTab("Practice", buddy.comeback));
        }
        card(parent, "Class mission", Math.min(Number(buddy.classMission.completed), 100) + " of 100 student/question pairs solved in the past seven days");
        const challenges = card(parent, "Practice challenges");
        button("Boss Battle", challenges, () => showTab("Practice", { game: "Boss Battle" }));
        button("Escape Room Review", challenges, () => showTab("Practice", { game: "Escape Room Review" }));
        renderConceptMatch(parent, cards);
        renderCodeDetective(parent);
        const showcase = card(parent, "Achievement Showcase", "Choose which badges to share anonymously with your section.");
        if (!achievements.earned.length) element("p", "Earn a badge by solving an independent practice question or follow-up.", showcase);
        for (const badge of achievements.earned) {
            const badgeCard = card(showcase, badge.title, badge.shared ? "Shared anonymously" : "Private");
            button(badge.shared ? "Stop sharing" : "Share with section", badgeCard, async () => {
                await api("/achievements/" + badge.key, "PUT", { shared: !badge.shared });
                if (active()) await showTab("Games");
            });
        }
        const feed = card(showcase, "Shared in your section");
        if (!achievements.shared.length) element("p", "No badges shared yet.", feed);
        for (const badge of achievements.shared) card(feed, badge.title, badge.yours ? "Your achievement" : "Shared by a classmate");
    }

    async function renderFeedback(parent, active) {
        const { form, finish } = editor(parent, "Send feedback", async values => {
            await api("/feedback", "POST", values);
            if (active()) {
                form.reset();
                setStatus("Feedback sent.");
            }
        });
        field(form, "kind", "Feedback type", { choices: role === "student" ? [["class", "Ask your teacher to clarify a lesson"], ["bug", "Report a system issue"]] : [["bug", "Report a system issue"]] });
        field(form, "title", "Title", { maxlength: 180 });
        field(form, "detail", "What needs attention? Include the page or topic if relevant.", { type: "textarea", maxlength: 2000 });
        finish();
        if (role === "student") return;
        const { items } = await api("/feedback");
        if (!active()) return;
        const inbox = card(parent, role === "teacher" ? "Class feedback inbox" : "Bug report inbox");
        if (!items.length) element("p", "No reports yet.", inbox);
        for (const item of items) {
            const row = card(inbox, item.title, [item.section_name, dateText(item.created_at), item.reviewed_at ? "Reviewed" : "New"].filter(Boolean).join(" · "));
            element("p", item.detail, row, "learning-preserve");
            if (!item.reviewed_at) button("Mark reviewed", row, async () => {
                await api("/feedback/" + item.id, "PATCH");
                if (active()) await showTab("Feedback");
            });
        }
    }

    async function renderTransfer(parent, active) {
        const response = await fetch("/admin/sections");
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || "Could not load sections.");
        if (!active()) return;
        const result = element("div", "", null, "learning-form");
        const { form, finish } = editor(parent, "Preview access changes", async values => {
            const preview = await api("/transfer/" + encodeURIComponent(values.student) + "/" + encodeURIComponent(values.section));
            if (!active()) return;
            result.replaceChildren();
            card(result, preview.student.name, (preview.student.section_name || "No section") + " → " + preview.destination.section_name);
            for (const [label, items] of [["Learning materials", preview.modules], ["Assignments", preview.assignments]]) {
                const list = card(result, label);
                const changed = items.filter(item => Number(item.current_access) !== Number(item.next_access));
                if (!changed.length) element("p", "No access changes.", list);
                changed.forEach(item => element("p", (Number(item.next_access) ? "Gains: " : "Loses: ") + item.title, list));
            }
            if (Number(preview.student.section_id) !== Number(preview.destination.id)) {
                button("Confirm transfer", result, async () => {
                    if (!window.confirm("Move this student to " + preview.destination.section_name + "?")) return;
                    await api("/transfer/" + preview.student.id + "/" + preview.destination.id, "POST",
                        { fromSectionId: preview.student.section_id });
                    if (active()) {
                        result.replaceChildren();
                        setStatus("Transfer saved. The student can sign in again to see the new section.");
                    }
                }, "learning-action learning-primary");
            }
        });
        field(form, "student", "Student's account ID", { type: "number", min: 1 });
        field(form, "section", "Destination section", { choices: (data.sections || []).map(section => [section.id, section.section_name]) });
        finish();
        parent.append(result);
    }

    async function renderUsage(parent, active) {
        const { rows } = await api("/usage");
        if (!active()) return;
        element("p", "Past 30 days of measured generation usage across Study Hub, study chat, solo practice, and Arena. Estimates exclude moderation and transcription.", parent, "learning-muted");
        if (!rows.length) element("p", "No usage recorded yet.", parent);
        for (const row of rows) {
            const section = card(parent, row.section + " · " + row.model, row.requests + " requests");
            element("p", row.input_tokens + " input tokens · " + row.output_tokens + " output tokens", section);
            element("p", row.estimatedUsd === null ? "Estimate unavailable until rates are configured." : "Estimated USD " + row.estimatedUsd.toFixed(4), section);
        }
    }

    async function renderFeatureControls(parent, active) {
        const { sections } = await api("/sections/features");
        if (!active()) return;
        for (const section of sections) {
            const { form, finish } = editor(parent, "Save section features", async values => {
                await api("/sections/" + section.id + "/features", "PUT", {
                    games: Boolean(values.games), tutor: Boolean(values.tutor), arena: Boolean(values.arena), voice: Boolean(values.voice)
                });
                if (active()) setStatus("Section features saved.");
            });
            element("h3", section.section_name, form);
            for (const [name, label] of [["games", "Study Hub games"], ["tutor", "Tutor tools"], ["arena", "Arena debaters and community"], ["voice", "Voice recording and transcription"]]) {
                const check = field(form, name, label, { type: "checkbox", required: false });
                check.checked = Boolean(Number(section[name]));
            }
            finish();
        }
    }

    const accessibilityKey = "aicee_learning_accessibility";
    function applyAccessibility(preferences) {
        dialog.dataset.textSize = preferences.size === "large" ? "large" : "standard";
        dialog.dataset.highContrast = preferences.contrast ? "on" : "off";
    }
    try {
        applyAccessibility(JSON.parse(localStorage.getItem(accessibilityKey) || "{}") || {});
    } catch { /* A removed or invalid preference falls back to defaults. */ }

    function renderAccessibility(parent) {
        const { form, finish } = editor(parent, "Save display preferences", values => {
            const preferences = { size: values.size, contrast: Boolean(values.contrast) };
            localStorage.setItem(accessibilityKey, JSON.stringify(preferences));
            applyAccessibility(preferences);
            setStatus("Workspace display preferences saved on this device.");
        });
        const size = field(form, "size", "Workspace text size", { choices: [["standard", "Standard"], ["large", "Large"]] });
        size.value = dialog.dataset.textSize || "standard";
        const contrast = field(form, "contrast", "High contrast", { type: "checkbox", required: false });
        contrast.checked = dialog.dataset.highContrast === "on";
        finish();
    }

    const studentTabs = {
        Today: renderToday, Practice: renderPractice, Flashcards: renderCards, Library: renderLibrary,
        Focus: renderFocus, Tutor: renderTutor, Calendar: renderCalendar, "Topic Map": renderMap,
        Games: renderGames, Feedback: renderFeedback, Accessibility: renderAccessibility, Collections: renderCollections, Buddy: renderBuddy
    };
    const teacherTabs = {
        "Question Bank": renderBank, Insights: renderInsights, Planning: renderTeacherPlanning, Calendar: renderCalendar,
        Feedback: renderFeedback, Collections: renderCollections, Rubrics: renderRubrics, "Demo Classroom": renderDemo,
        Accessibility: renderAccessibility, Buddy: renderBuddy
    };
    const adminTabs = {
        "Service Status": renderStatus, "Transfer Preview": renderTransfer, Feedback: renderFeedback,
        "AI Usage": renderUsage, "Section Features": renderFeatureControls, Accessibility: renderAccessibility, Buddy: renderBuddy
    };
    let enabledStudentFeatures = { games: true, tutor: true };

    const slug = name => name.toLowerCase().replaceAll(" ", "-");
    const rolePages = { student: studentTabs, teacher: teacherTabs, admin: adminTabs };
    const groups = {
        student: [
            ["Study tools", ["Today", "Practice", "Flashcards", "Tutor", "Focus"]],
            ["Learning resources", ["Library", "Topic Map", "Collections", "Calendar"]],
            ["Campus life", ["Buddy", "Games", "Feedback", "Accessibility"]]
        ],
        teacher: [
            ["Classroom", ["Question Bank", "Collections", "Rubrics", "Calendar", "Planning"]],
            ["Support & insights", ["Insights", "Feedback", "Demo Classroom", "Buddy", "Accessibility"]]
        ],
        admin: [
            ["School operations", ["Transfer Preview", "Section Features", "Service Status", "AI Usage"]],
            ["Support", ["Feedback", "Buddy", "Accessibility"]]
        ]
    };
    const icons = { Buddy: "paw", Today: "compass", Tutor: "wand-magic-sparkles", Calendar: "calendar-days",
        Practice: "pen-ruler", Flashcards: "layer-group", Library: "book", Games: "gamepad", Feedback: "comment-dots",
        Accessibility: "universal-access", Insights: "chart-simple", "Service Status": "heart-pulse" };

    window.installLearningNavigation = navByRole => {
        for (const [name, nav] of Object.entries(navByRole)) {
            if (!nav || !groups[name]) continue;
            for (const [heading, pages] of groups[name]) {
                const group = element("details", "", nav, "campus-nav-group");
                group.open = true;
                element("summary", heading, group);
                for (const label of pages) {
                    const link = button(label, group, () => showTab(label), "sidebar-link campus-nav-link");
                    link.dataset.campusPage = "campus/" + slug(label);
                    const icon = element("i", "", null, "fa-solid fa-" + (icons[label] || "book-open"));
                    icon.setAttribute("aria-hidden", "true");
                    link.prepend(icon);
                }
            }
        }
    };

    function showTab(name, context) {
        return navigateTo("campus/" + slug(name), context);
    }

    window.openLearningPage = async (page, selectedRole, context) => {
        role = selectedRole;
        const available = rolePages[role];
        const name = Object.keys(available || {}).find(key => slug(key) === page);
        if (!name || !currentUser?.id) return navigateTo("dashboard");
        const current = ++screenNumber;
        const active = () => !dialog.classList.contains("hidden") && current === screenNumber;
        dialog.classList.remove("hidden");
        const title = document.getElementById("learning-workspace-title");
        title.textContent = name;
        document.getElementById("current-page-title").textContent = name;
        title.focus({ preventScroll: true });
        dialog.parentElement.scrollTop = 0;
        setStatus("Loading…");
        try {
            if (role === "student" && ["Games", "Tutor", "Library"].includes(name)) {
                const flags = await api("/features");
                if (!active()) return;
                enabledStudentFeatures = flags;
                if ((name === "Games" && !flags.games) || (name === "Tutor" && !flags.tutor)) {
                    return setStatus("This tool is disabled for your section.", true);
                }
            }
            await available[name](content, active, context);
            if (active() && status.textContent === "Loading…") setStatus("");
        } catch (error) {
            if (active()) setStatus(error.message, true);
        }
    };

    window.openLearningWorkspace = async (context = {}) => {
        if (context.tutor) closeAIModal();
        return showTab(context.tutor ? "Tutor" : currentRole === "teacher" ? "Question Bank" : currentRole === "admin" ? "Service Status" : "Today", context);
    };
    window.saveLearningImage = async (file, title) => {
        const bitmap = await createImageBitmap(file);
        try {
            const canvas = document.createElement("canvas");
            const scale = Math.min(1, 384 / Math.max(bitmap.width, bitmap.height));
            canvas.width = Math.max(1, Math.round(bitmap.width * scale));
            canvas.height = Math.max(1, Math.round(bitmap.height * scale));
            const context = canvas.getContext("2d");
            context.fillStyle = "#fff";
            context.fillRect(0, 0, canvas.width, canvas.height);
            context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            const image = canvas.toDataURL("image/jpeg", 0.48);
            if (image.length > 60000) throw new Error("This image is too detailed for a saved thumbnail.");
            await api("/items", "POST", { kind: "image", title: title.slice(0, 180), image });
        } finally {
            bitmap.close();
        }
    };
    let buddyCleanup;
    window.invalidateLearningPage = () => {
        ++screenNumber;
        buddyCleanup?.();
        buddyCleanup = undefined;
        clearInterval(timer);
        status.textContent = "";
        content.replaceChildren();
    };
})();
