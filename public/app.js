// EduVision AI - Main Script
let currentRole = 'student';
let currentConversationId = null;
let currentUser = {
    id: null,
    name: "",
    role: "",
    email: "",
    student_number: "",
    grade_level: "",
    password_login_enabled: true,
    google_linked: false,
    bio: "",
    section_name: "",
    created_at: null,
    diagnostic_completed: 0,
    must_change_password: 0
};

const AICEE_SETTINGS_KEY = "aicee_ui_settings";
const AICEE_TOKEN_KEY = "aicee_auth_token";
let googleAuthMode = "login";
let googleButtonSlotId = "google-auth-home-slot";
let googleIdentityReady = false;
let googleIdentityRetry = 0;
let activationGoogleCredential = "";
let rosterPreviewReady = false;
let rosterActivationCards = [];
let rosterCurrentStatus = "pending";
let rosterCurrentPage = 1;
let rosterUnmatchedAccounts = [];
let rosterPreviewFile = null;
let rosterPreviewRows = [];
let aiPendingAttachments = [];
let activeAiceeRecorder = null;
let activeAiceeMicStream = null;
let activeAiceeVoiceTarget = null;
let lastAIceeSpeechText = "";
let rosterDecisionMap = {};
const AICEE_API_ORIGIN =
    ((window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost") && window.location.port === "5500")
        ? "http://localhost:3000"
        : window.location.origin;

const nativeFetch = window.fetch.bind(window);
let authRedirectInProgress = false;

function clearAiceeSession() {
    localStorage.removeItem("user");
    localStorage.removeItem(AICEE_TOKEN_KEY);
    currentConversationId = null;
    if (typeof arenaOwnerId !== "undefined") arenaOwnerId = null;
    if (typeof activeArenaDebateId !== "undefined") activeArenaDebateId = null;
    if (typeof activeArenaData !== "undefined") activeArenaData = null;
}

function showSignedOutScreen(message) {
    if (authRedirectInProgress) return;

    authRedirectInProgress = true;
    clearAiceeSession();
    activationGoogleCredential = "";
    placeGoogleButton("google-auth-home-slot", "login");

    currentUser = {
        id: null,
        name: "",
        role: "",
        email: "",
        student_number: "",
        grade_level: "",
        email_verified: false,
        google_linked: false,
        password_login_enabled: true,
        bio: "",
        section_name: "",
        created_at: null,
        diagnostic_completed: 0,
        must_change_password: 0
    };

    const mainApp = document.getElementById("main-app");
    const loginPage = document.getElementById("login-page");
    const errorBox = document.getElementById("login-error");

    if (mainApp) mainApp.classList.add("hidden");
    if (loginPage) loginPage.classList.remove("hidden");

    if (errorBox) {
        errorBox.textContent =
            message ||
            "Your session expired. Please sign in again.";
    }

    setTimeout(() => {
        authRedirectInProgress = false;
    }, 500);
}

window.fetch = async function aiceeAuthenticatedFetch(
    input,
    init = {}
) {
    const requestUrl =
        typeof input === "string"
            ? input
            : input.url;

    const isAiceeApi =
        String(requestUrl).startsWith("/") ||
        String(requestUrl).startsWith(AICEE_API_ORIGIN);

    const headers = new Headers(
        init.headers ||
        (
            typeof Request !== "undefined" &&
            input instanceof Request
                ? input.headers
                : undefined
        )
    );

    const token = localStorage.getItem(
        AICEE_TOKEN_KEY
    );

    if (isAiceeApi && token) {
        headers.set(
            "Authorization",
            `Bearer ${token}`
        );
    }

    const resolvedInput =
        typeof input === "string" && input.startsWith("/")
            ? `${AICEE_API_ORIGIN}${input}`
            : input;

    const response = await nativeFetch(
        resolvedInput,
        {
            ...init,
            headers
        }
    );

    const requestPath = String(requestUrl).split("?")[0];
    const isPublicAuthRequest = [
        "/login",
        "/forgot-password",
        "/reset-password",
        "/auth/student/activate",
        "/auth/google/login",
        "/auth/email/verification/confirm"
    ].some(path => requestPath.endsWith(path));

    if (
        isAiceeApi &&
        response.status === 401 &&
        !isPublicAuthRequest
    ) {
        let message =
            "Your session expired. Please sign in again.";

        let code = "";

        try {
            const cloned = response.clone();
            const data = await cloned.json();
            message = data.message || message;
            code = String(data.code || "");
        } catch (error) {
            // Keep the default message when the response is not JSON.
        }

        const sessionCodes = new Set([
            "AUTH_REQUIRED",
            "SESSION_EXPIRED",
            "SESSION_REVOKED",
            "INVALID_TOKEN",
            "ACCOUNT_NOT_FOUND"
        ]);

        if (sessionCodes.has(code)) {
            showSignedOutScreen(message);
        }
    }

    return response;
};

const defaultAiceeSettings = {
    theme: "system",
    accent: "blue",
    animations: true,
    compact: false,
    loginAnimation: true
};

let aiceeSettings = {
    ...defaultAiceeSettings
};

// Dynamic data loaded from the database
let sampleModules = [];
let recentGrades = [];
let assignmentsList = [];
let fullGradesList = [];


// =====================================================
// AICEE LEARNING PROFILE
// =====================================================
let latestDiagnosticResults = [];
let diagnosticHistory = [];
let diagnosticStatus = {
    has_completed: false,
    can_take: true,
    last_taken_at: null,
    next_available_at: null
};

/*
    Secure token for the exact diagnostic
    question set assigned to the student.
*/
let currentDiagnosticSetToken = "";
let aiLearningMaterials = [];

console.log("✅ EduVision app.js loaded");


function getLetterGrade(score) {

    const numericScore = Number(score);

    if (numericScore >= 90) return "A";
    if (numericScore >= 85) return "B+";
    if (numericScore >= 80) return "B";
    if (numericScore >= 75) return "C";

    return "F";

}

function populateRecentGrades() {
    const tbody = document.getElementById('recent-grades-tbody');
    if (!tbody) return;
    tbody.innerHTML = '';
    recentGrades.forEach(row => {
        const tr = document.createElement('tr');
        tr.className = "border-b last:border-none hover:bg-gray-50 transition-colors";
        tr.innerHTML = `
            <td class="py-4">${row[0]}</td>
            <td class="py-4">${row[1]}</td>
            <td class="py-4 text-center font-medium ${parseInt(row[2]) > 85 ? 'text-emerald-600' : 'text-amber-600'}">${row[2]}</td>
            <td class="py-4 text-gray-500">${row[3]}</td>
        `;
        tbody.appendChild(tr);
    });
}

function populateUpcoming(assignments = []) {

    const container =
        document.getElementById(
            "upcoming-deadlines"
        );

    if (!container) return;

    const upcomingAssignments =
        assignments
            .filter(assignment => {

                if (!assignment.due_date) {
                    return false;
                }

                const dueDate =
                    new Date(
                        assignment.due_date
                    );

                return (
                    !Number.isNaN(
                        dueDate.getTime()
                    ) &&
                    dueDate >= new Date()
                );

            })
            .sort(
                (a, b) =>
                    new Date(a.due_date) -
                    new Date(b.due_date)
            )
            .slice(0, 4);

    if (
        upcomingAssignments.length === 0
    ) {

        container.innerHTML = `
            <div class="bg-gray-50 rounded-2xl p-6 text-center">

                <div class="text-3xl mb-3">
                    🎉
                </div>

                <p class="font-medium text-gray-700">
                    No upcoming deadlines
                </p>

                <p class="text-xs text-gray-500 mt-1">
                    You're all caught up for now.
                </p>

            </div>
        `;

        return;

    }

    container.innerHTML =
        upcomingAssignments
            .map(assignment => {

                const dueDate =
                    new Date(
                        assignment.due_date
                    );

                const difference =
                    dueDate.getTime() -
                    new Date().getTime();

                const daysLeft =
                    Math.ceil(
                        difference /
                        (
                            1000 *
                            60 *
                            60 *
                            24
                        )
                    );

                let deadlineLabel;

                if (daysLeft <= 0) {
                    deadlineLabel =
                        "Due today";
                } else if (daysLeft === 1) {
                    deadlineLabel =
                        "1d left";
                } else {
                    deadlineLabel =
                        `${daysLeft}d`;
                }

                const formattedDate =
                    dueDate.toLocaleString(
                        "en-PH",
                        {
                            month: "short",
                            day: "numeric",
                            hour: "numeric",
                            minute: "2-digit"
                        }
                    );

                const relatedSubject =
                    assignment.module_title
                        ? assignment.module_title
                        : "General Assignment";

                return `
                    <div class="flex gap-4 items-center bg-gray-50 p-4 rounded-2xl">

                        <div class="w-10 h-10 bg-blue-100 text-blue-600 rounded-2xl flex items-center justify-center text-xl shrink-0">

                            <i class="fa-solid fa-file-pen"></i>

                        </div>

                        <div class="flex-1 min-w-0">

                            <div class="font-medium truncate">
                                ${escapeHTML(
                                    assignment.title
                                )}
                            </div>

                            <div class="text-xs text-gray-500">

                                ${escapeHTML(
                                    relatedSubject
                                )}

                                • Due ${formattedDate}

                            </div>

                        </div>

                        <div class="text-xs bg-white px-3 py-1 rounded-xl text-blue-600 font-medium whitespace-nowrap">

                            ${deadlineLabel}

                        </div>

                    </div>
                `;

            })
            .join("");

}

async function loadUpcomingDeadlines() {

    if (currentRole !== "student") {
        return;
    }

    const container =
        document.getElementById(
            "upcoming-deadlines"
        );

    if (container) {

        container.innerHTML = `
            <div class="bg-gray-50 rounded-2xl p-5 text-sm text-gray-500">
                Loading deadlines...
            </div>
        `;

    }

    try {

        const response = await fetch(
            `/assignments/student/${currentUser.id}`
        );

        const data =
            await response.json();

        if (
            !response.ok ||
            !data.success
        ) {

            throw new Error(
                data.message ||
                "Failed to load deadlines."
            );

        }

        populateUpcoming(
            data.assignments || []
        );

    } catch (error) {

        console.error(
            "Upcoming deadlines error:",
            error
        );

        if (container) {

            container.innerHTML = `
                <div class="bg-red-50 text-red-600 rounded-2xl p-5 text-sm">
                    Failed to load deadlines.
                </div>
            `;

        }

    }

}

function populateAssignments() {

    const container =
        document.getElementById(
            "assignments-list"
        );

    if (!container) return;

    container.innerHTML = "";

    if (
        !Array.isArray(assignmentsList) ||
        assignmentsList.length === 0
    ) {

        container.innerHTML = `
            <div class="bg-white border border-gray-100 rounded-3xl p-10 text-center">

                <div class="text-5xl mb-4">
                    📝
                </div>

                <h3 class="text-lg font-semibold text-gray-800">
                    No assignments yet
                </h3>

                <p class="text-sm text-gray-500 mt-2">
                    ${
                        currentRole === "teacher"
                            ? "Create an assignment for your sections."
                            : "Your teacher has not assigned any tasks yet."
                    }
                </p>

            </div>
        `;

        return;

    }

    assignmentsList.forEach(
        assignment => {

            const div =
                document.createElement("div");

            div.className =
                "bg-white border border-gray-100 rounded-3xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5 card-hover";

            const dueDate =
                formatAssignmentDate(
                    assignment.due_date
                );

            const isOverdue =
                assignment.due_date &&
                new Date(assignment.due_date) <
                    new Date();

            const statusText =
                isOverdue
                    ? "Overdue"
                    : assignment.status || "Pending";

            const statusClass =
                isOverdue
                    ? "bg-red-100 text-red-600"
                    : "bg-amber-100 text-amber-600";

            const teacherDetails =
                currentRole === "student"
                    ? `
                        <p class="text-xs text-gray-500 mt-1">
                            Teacher:
                            ${assignment.teacher_name || "—"}
                        </p>
                    `
                    : `
                        <p class="text-xs text-gray-500 mt-1">
                            Sections:
                            ${assignment.assigned_sections || "—"}
                        </p>
                    `;

            div.innerHTML = `

                <div class="flex items-start gap-4">

                    <div class="w-12 h-12 bg-blue-50 text-blue-600 rounded-2xl flex items-center justify-center text-xl shrink-0">

                        <i class="fa-solid fa-file-pen"></i>

                    </div>

                    <div>

                        <h3 class="font-semibold text-lg text-gray-900">
                            ${escapeHTML(
                                assignment.title
                            )}
                        </h3>

                        <p class="text-sm text-gray-600 mt-1">
                            ${
                                escapeHTML(
                                    assignment.description ||
                                    "No description provided."
                                )
                            }
                        </p>

                        <p class="text-xs text-gray-500 mt-2">

                            ${
                                assignment.module_title
                                    ? `Module: ${escapeHTML(
                                        assignment.module_title
                                    )} • `
                                    : ""
                            }

                            Due: ${dueDate}

                        </p>

                        ${teacherDetails}

                    </div>

                </div>

                <div class="flex items-center gap-3">

                    <span class="px-4 py-1.5 rounded-full text-xs font-semibold ${statusClass}">
                        ${statusText}
                    </span>

                    <button
                        type="button"
                        onclick="viewAssignment(${assignment.id})"
                        class="px-4 py-2 border border-gray-200 hover:bg-gray-50 text-xs rounded-xl font-medium"
                    >
                        View Task
                    </button>

                </div>

            `;

            container.appendChild(div);

        }
    );

}

function populateFullGrades() {

    const tbody =
        document.getElementById(
            "full-grades-tbody"
        );

    if (!tbody) return;

    tbody.innerHTML = "";

    if (
        !Array.isArray(fullGradesList) ||
        fullGradesList.length === 0
    ) {

        tbody.innerHTML = `
            <tr>
                <td
                    colspan="5"
                    class="py-10 text-center text-gray-500"
                >
                    No grades available yet.
                </td>
            </tr>
        `;

        return;
    }

    fullGradesList.forEach(item => {

        const tr =
            document.createElement("tr");

        tr.className =
            "border-b last:border-none hover:bg-gray-50 transition-colors";

        const numericScore =
            parseFloat(item.score) || 0;

        const scoreColor =
            numericScore >= 85
                ? "text-emerald-600"
                : numericScore >= 75
                    ? "text-amber-600"
                    : "text-red-600";

        const statusClass =
            numericScore >= 75
                ? "bg-emerald-100 text-emerald-700"
                : "bg-red-100 text-red-700";

        tr.innerHTML = `
            <td class="py-4 font-semibold text-gray-800">
                ${item.subject}

                <span class="text-xs font-normal text-gray-400">
                    (${item.code || "—"})
                </span>
            </td>

            <td class="py-4 text-gray-600">
                ${item.instructor || "—"}
            </td>

            <td class="py-4 font-bold ${scoreColor}">
                ${item.score}
            </td>

            <td class="py-4 font-semibold text-gray-700">
                ${item.grade}
            </td>

            <td class="py-4">
                <span class="px-3 py-1 rounded-full text-xs font-medium ${statusClass}">
                    ${item.status}
                </span>
            </td>
        `;

        tbody.appendChild(tr);

    });

}
function getInitials(name) {
    return String(name || "A")
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map(part => part.charAt(0).toUpperCase())
        .join("") || "A";
}

function formatMemberSince(value) {
    if (!value) return "Not available";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return "Not available";
    }

    return date.toLocaleDateString("en-PH", {
        month: "long",
        year: "numeric"
    });
}

function updateProfileBioCount() {
    const input = document.getElementById("edit-bio");
    const counter = document.getElementById("profile-bio-count");

    if (input && counter) {
        counter.textContent = `${input.value.length} / 240`;
    }
}

function updateIdentitySurfaces() {
    const initials = getInitials(currentUser.name);

    const profileAvatar = document.getElementById("profile-avatar-initials");
    const headerAvatar = document.getElementById("header-avatar-initials");
    const headerName = document.getElementById("header-name");
    const userName = document.getElementById("user-name");

    if (profileAvatar) profileAvatar.textContent = initials;
    if (headerAvatar) headerAvatar.textContent = initials;
    if (headerName) headerName.textContent = currentUser.name || "AICEE User";
    if (userName) userName.textContent = currentUser.name || "AICEE User";
}

function populateProfile() {
    const profileName = document.getElementById("profile-name");
    const profileRole = document.getElementById("profile-role");
    const profileRoleBadge = document.getElementById("profile-role-badge");
    const profileEmail = document.getElementById("profile-email");
    const profileSection = document.getElementById("profile-section");
    const profileBioPreview = document.getElementById("profile-bio-preview");
    const profileAccountId = document.getElementById("profile-account-id");
    const profileMemberSince = document.getElementById("profile-member-since");

    const editName = document.getElementById("edit-name");
    const editEmail = document.getElementById("edit-email");
    const editBio = document.getElementById("edit-bio");

    const role = String(currentUser.role || "student");
    const formattedRole = role.charAt(0).toUpperCase() + role.slice(1);

    const aiPrivacyNote = document.getElementById("profile-ai-privacy-note");
    const profileEditorTitle = document.getElementById("profile-editor-title");
    const profileEditorDescription = document.getElementById("profile-editor-description");

    if (aiPrivacyNote) {
        aiPrivacyNote.classList.toggle("hidden", role !== "student");
    }

    if (profileEditorTitle) {
        profileEditorTitle.textContent = role === "student"
            ? "Help AIcee understand you"
            : "Edit your profile";
    }

    if (profileEditorDescription) {
        profileEditorDescription.textContent = role === "student"
            ? "Your name, section, and learning note help AIcee personalize guidance. This is not a social profile."
            : "Keep your account information accurate and up to date.";
    }

    if (profileName) profileName.textContent = currentUser.name || "No name";
    if (profileRole) profileRole.textContent = formattedRole;
    if (profileRoleBadge) profileRoleBadge.textContent = formattedRole;
    if (profileEmail) profileEmail.textContent = currentUser.email || "No email";
    if (profileSection) {
        profileSection.textContent = currentUser.section_name ||
            (role === "teacher" ? "Teacher account" : "No section assigned");
    }
    if (profileBioPreview) {
        profileBioPreview.textContent = currentUser.bio ||
            "Add a short bio so your profile feels more personal.";
    }
    if (profileAccountId) profileAccountId.textContent = currentUser.id ? `#${currentUser.id}` : "—";
    if (profileMemberSince) profileMemberSince.textContent = formatMemberSince(currentUser.created_at);

    if (editName) editName.value = currentUser.name || "";
    if (editEmail) editEmail.value = currentUser.email || "";
    if (editBio) editBio.value = currentUser.bio || "";
    if (editName) {
        editName.readOnly = role === "student";
        editName.title = role === "student" ? "Student names come from the official roster." : "";
    }
    if (editEmail) {
        editEmail.disabled = role === "student";
        editEmail.title = role === "student" ? "Verify or change recovery email in Settings." : "";
    }

    const completedFields = [
        Boolean(String(currentUser.name || "").trim()),
        Boolean(String(currentUser.email || "").trim()),
        Boolean(String(currentUser.bio || "").trim()),
        Boolean(String(currentUser.section_name || "").trim()) || role === "teacher"
    ];

    const completion = Math.round(
        (completedFields.filter(Boolean).length / completedFields.length) * 100
    );

    const completionValue = document.getElementById("profile-completion-value");
    const completionRingText = document.getElementById("profile-progress-ring-text");
    const completionRing = document.getElementById("profile-progress-ring");
    const completionBar = document.getElementById("profile-completion-bar");
    const completionMessage = document.getElementById("profile-completion-message");

    if (completionValue) completionValue.textContent = completion;
    if (completionRingText) completionRingText.textContent = `${completion}%`;
    if (completionRing) completionRing.style.setProperty("--profile-progress", `${completion * 3.6}deg`);
    if (completionBar) completionBar.style.width = `${completion}%`;
    if (completionMessage) {
        completionMessage.textContent = completion === 100
            ? "Your profile is complete and ready to represent you across AICEE."
            : "Add your bio and complete the missing account details to finish your profile.";
    }

    updateProfileBioCount();
    updateIdentitySurfaces();
}

async function loadProfile() {
    try {
        const response = await fetch(
            `/profile/${currentUser.id}`
        );

        const data = await response.json();

        if (!response.ok || !data.success) {
            throw new Error(data.message || "Profile failed to load.");
        }

        currentUser.id = data.user.id;
        currentUser.name = data.user.name || "";
        currentUser.email = data.user.email || "";
        currentUser.email_verified = Boolean(data.user.email_verified_at);
        currentUser.student_number = data.user.student_number || currentUser.student_number || "";
        currentUser.grade_level = data.user.grade_level || currentUser.grade_level || "";
        currentUser.password_login_enabled = data.user.password_login_enabled === undefined
            ? currentUser.password_login_enabled !== false
            : Number(data.user.password_login_enabled) === 1;
        currentUser.role = String(data.user.role || "student").toLowerCase();
        currentUser.bio = data.user.bio || "";
        currentUser.section_name = data.user.section_name || "";
        currentUser.created_at = data.user.created_at || null;

        localStorage.setItem("user", JSON.stringify(currentUser));
        populateProfile();
    } catch (error) {
        console.error("Load profile error:", error);

        const status = document.getElementById("profile-save-status");
        if (status) {
            status.className = "text-sm text-red-600 min-h-[20px]";
            status.textContent = error.message;
        }
    }
}

async function updateProfile(event) {
    if (event) event.preventDefault();

    const inputName = document.getElementById("edit-name");
    const inputEmail = document.getElementById("edit-email");
    const inputBio = document.getElementById("edit-bio");
    const saveButton = document.getElementById("profile-save-button");
    const status = document.getElementById("profile-save-status");

    const name = inputName?.value.trim() || "";
    const email = inputEmail?.value.trim() || "";
    const bio = inputBio?.value.trim() || "";

    if (currentRole !== "student" && (!name || !email)) {
        if (status) {
            status.className = "text-sm text-red-600 min-h-[20px]";
            status.textContent = "Name and email are required.";
        }
        return;
    }

    try {
        if (saveButton) {
            saveButton.disabled = true;
            saveButton.innerHTML = `<span class="flex items-center justify-center gap-2"><span class="aicee-spinner"></span>Saving...</span>`;
        }

        if (status) {
            status.className = "text-sm text-blue-600 min-h-[20px]";
            status.textContent = "Saving your changes...";
        }

        const response = await fetch(
            `/profile/${currentUser.id}`,
            {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(currentRole === "student" ? { bio } : { name, email, bio })
            }
        );

        const data = await response.json();

        if (!response.ok || !data.success) {
            throw new Error(data.message || "Failed to update profile.");
        }

        if (currentRole !== "student") {
            currentUser.name = name;
            currentUser.email = email;
        }
        currentUser.bio = bio;

        await loadProfile();

        if (status) {
            status.className = "text-sm text-emerald-600 min-h-[20px]";
            status.textContent = "Profile saved successfully.";
        }

        showMessagePopup(
            "Profile Updated",
            "Your profile information has been saved successfully.",
            "success"
        );
    } catch (error) {
        console.error("Update profile error:", error);

        if (status) {
            status.className = "text-sm text-red-600 min-h-[20px]";
            status.textContent = error.message;
        }
    } finally {
        if (saveButton) {
            saveButton.disabled = false;
            saveButton.innerHTML = `<span class="flex items-center justify-center gap-2"><i class="fa-regular fa-floppy-disk"></i>Save changes</span>`;
        }
    }
}


function createSidebar(role) {
    const studentNav = document.getElementById('nav-student');
    const teacherNav = document.getElementById('nav-teacher');
    const adminNav = document.getElementById('nav-admin');
    
    if (studentNav) {
        studentNav.innerHTML = `
            <a onclick="navigateTo('dashboard')" class="sidebar-link flex items-center gap-3 px-5 py-3 text-gray-700 hover:bg-gray-100">
                <i class="fa-solid fa-house w-5"></i>
                <span class="font-medium">Dashboard</span>
            </a>

            <div class="px-5 pt-4 pb-1 text-[10px] font-bold uppercase tracking-[.18em] text-slate-400">AIcee Arena</div>
            <a onclick="navigateTo('arena')" class="sidebar-link flex items-center gap-3 px-5 py-3 text-gray-700 hover:bg-gray-100">
                <i class="fa-solid fa-bolt w-5 text-indigo-500"></i>
                <span class="font-medium">Arena & Debates</span>
            </a>

            <a href="/ai-assistant" onclick="openAIAssistant(event)" class="sidebar-link flex items-center gap-3 px-5 py-3 text-gray-700 hover:bg-gray-100">
                <i class="fa-solid fa-robot w-5"></i>
                <span class="font-medium">AIcee Study Assistant</span>
            </a>

            <a onclick="navigateTo('profile')" class="sidebar-link flex items-center gap-3 px-5 py-3 text-gray-700 hover:bg-gray-100">
                <i class="fa-solid fa-brain w-5"></i>
                <span class="font-medium">My Learning Profile</span>
            </a>

            <a onclick="openDiagnosticQuiz()" class="sidebar-link flex items-center gap-3 px-5 py-3 text-gray-700 hover:bg-gray-100">
                <i class="fa-solid fa-clipboard-question w-5"></i>
                <span class="font-medium">Diagnostic Assessment</span>
            </a>

            <a onclick="navigateTo('settings')" class="sidebar-link flex items-center gap-3 px-5 py-3 text-gray-700 hover:bg-gray-100">
                <i class="fa-solid fa-sliders w-5"></i>
                <span class="font-medium">Settings</span>
            </a>
        `;
    }
    if (teacherNav) {
        teacherNav.innerHTML = `
            <a onclick="navigateTo('dashboard')" class="sidebar-link flex items-center gap-3 px-5 py-3 text-gray-700 hover:bg-gray-100"><i class="fa-solid fa-house w-5"></i><span class="font-medium">Dashboard</span></a>
            <a href="/ai-assistant" onclick="openAIAssistant(event)" class="sidebar-link flex items-center gap-3 px-5 py-3 text-gray-700 hover:bg-gray-100"><i class="fa-solid fa-robot w-5"></i><span class="font-medium">AIcee Assistant</span></a>
            <a onclick="navigateTo('students')" class="sidebar-link flex items-center gap-3 px-5 py-3 text-gray-700 hover:bg-gray-100"><i class="fa-solid fa-users w-5"></i><span class="font-medium">Student Learning Profiles</span></a>
            <a onclick="navigateTo('modules')" class="sidebar-link flex items-center gap-3 px-5 py-3 text-gray-700 hover:bg-gray-100"><i class="fa-solid fa-book-open w-5"></i><span class="font-medium">Learning Materials</span></a>
            <a onclick="navigateTo('profile')" class="sidebar-link flex items-center gap-3 px-5 py-3 text-gray-700 hover:bg-gray-100"><i class="fa-solid fa-user w-5"></i><span class="font-medium">Profile</span></a>
            <a onclick="navigateTo('settings')" class="sidebar-link flex items-center gap-3 px-5 py-3 text-gray-700 hover:bg-gray-100"><i class="fa-solid fa-sliders w-5"></i><span class="font-medium">Settings</span></a>
        `;
    }

    if (adminNav) {
        adminNav.innerHTML = `
            <a onclick="navigateTo('dashboard')" class="sidebar-link flex items-center gap-3 px-5 py-3 text-gray-700 hover:bg-gray-100">
                <i class="fa-solid fa-gauge-high w-5"></i>
                <span class="font-medium">System Dashboard</span>
            </a>
            <a onclick="navigateTo('admin-accounts')" class="sidebar-link flex items-center gap-3 px-5 py-3 text-gray-700 hover:bg-gray-100">
                <i class="fa-solid fa-users-gear w-5"></i>
                <span class="font-medium">Account Management</span>
            </a>
            <a onclick="navigateTo('admin-roster')" class="sidebar-link flex items-center gap-3 px-5 py-3 text-gray-700 hover:bg-gray-100">
                <i class="fa-solid fa-id-card-clip w-5"></i>
                <span class="font-medium">Student Roster</span>
            </a>
            <a href="/ai-assistant" onclick="openAIAssistant(event)" class="sidebar-link flex items-center gap-3 px-5 py-3 text-gray-700 hover:bg-gray-100">
                <i class="fa-solid fa-robot w-5"></i>
                <span class="font-medium">AIcee Assistant</span>
            </a>
            <a onclick="navigateTo('admin-arena')" class="sidebar-link flex items-center gap-3 px-5 py-3 text-gray-700 hover:bg-gray-100">
                <i class="fa-solid fa-bolt w-5 text-indigo-500"></i>
                <span class="font-medium">Arena Management</span>
            </a>
            <a onclick="navigateTo('admin-content-safety')" class="sidebar-link flex items-center gap-3 px-5 py-3 text-gray-700 hover:bg-gray-100">
                <i class="fa-solid fa-shield-halved w-5 text-rose-500"></i>
                <span class="font-medium">Content Safety</span>
            </a>
            <a onclick="navigateTo('admin-sections')" class="sidebar-link flex items-center gap-3 px-5 py-3 text-gray-700 hover:bg-gray-100">
                <i class="fa-solid fa-school w-5"></i>
                <span class="font-medium">Sections</span>
            </a>
            <a onclick="navigateTo('admin-data-sources')" class="sidebar-link flex items-center gap-3 px-5 py-3 text-gray-700 hover:bg-gray-100">
                <i class="fa-solid fa-diagram-project w-5"></i>
                <span class="font-medium">Data Sources</span>
            </a>
            <a onclick="navigateTo('profile')" class="sidebar-link flex items-center gap-3 px-5 py-3 text-gray-700 hover:bg-gray-100">
                <i class="fa-solid fa-user-shield w-5"></i>
                <span class="font-medium">My Admin Profile</span>
            </a>
            <a onclick="navigateTo('settings')" class="sidebar-link flex items-center gap-3 px-5 py-3 text-gray-700 hover:bg-gray-100">
                <i class="fa-solid fa-sliders w-5"></i>
                <span class="font-medium">Settings</span>
            </a>
        `;
    }

    for (const [nav, label] of [[studentNav, "Study Hub"], [teacherNav, "Teacher Workspace"], [adminNav, "System Status"]]) {
        if (!nav) continue;
        const workspace = document.createElement("button");
        workspace.type = "button";
        workspace.className = "sidebar-link flex items-center gap-3 px-5 py-3 text-left w-full";
        const icon = document.createElement("i");
        icon.className = "fa-solid fa-book-open w-5";
        icon.setAttribute("aria-hidden", "true");
        workspace.append(icon, document.createTextNode(label));
        workspace.addEventListener("click", () => window.openLearningWorkspace());
        nav.prepend(workspace);
    }
    enhanceInteractiveElements();
}

function switchRole(role) {

    const normalizedRole = String(role || "student")
        .trim()
        .toLowerCase();

    currentRole = normalizedRole;
    currentUser.role = normalizedRole;

    ["student", "teacher", "admin"].forEach(navRole => {
        const navElement = document.getElementById(`nav-${navRole}`);

        if (navElement) {
            navElement.classList.add("hidden");
        }
    });

    const activeNav = document.getElementById(`nav-${normalizedRole}`);

    if (activeNav) {
        activeNav.classList.remove("hidden");
    }

    const badge = document.getElementById("role-badge");

    if (badge) {
        badge.textContent = normalizedRole.toUpperCase();
    }

    updateIdentitySurfaces();
    setActiveSidebarPage("dashboard");
    hideAllDashboards();

    if (normalizedRole === "student") {
        const dashboard = document.getElementById("student-dashboard");

        if (dashboard) {
            dashboard.classList.remove("hidden");
        }
        loadArenaHome();
    } else if (normalizedRole === "teacher") {
        const dashboard = document.getElementById("teacher-dashboard");

        if (dashboard) {
            dashboard.classList.remove("hidden");
        }

        populateTeacherContent();

    } else {
        const dashboard = document.getElementById("admin-dashboard");

        if (dashboard) {
            dashboard.classList.remove("hidden");
        }

        loadAdminOverview();
    }

    const displayRole =
        normalizedRole.charAt(0).toUpperCase() +
        normalizedRole.slice(1);

    const headerName = document.getElementById("header-name");
    const headerRole = document.getElementById("header-role");
    const userNameElement = document.getElementById("user-name");

    if (headerName) {
        headerName.textContent = currentUser.name
            ? currentUser.name.split(" ")[0]
            : "";
    }

    if (headerRole) {
        headerRole.textContent = displayRole;
    }

    if (userNameElement) {
        userNameElement.textContent = currentUser.name || "";
    }

    const uploadButton = document.getElementById("upload-button");
    const newAssignmentButton =
        document.getElementById("new-assignment-button");
    const uploadModal = document.getElementById("upload-modal");

    const isTeacher = normalizedRole === "teacher";

    // Teacher keeps the Learning Materials workspace and upload feature.
    // Students do not get a separate Modules page; they can use assigned PDFs inside AIcee.
    if (uploadButton) {
        uploadButton.style.display = isTeacher ? "" : "none";
    }

    if (newAssignmentButton) {
        newAssignmentButton.style.display = "none";
    }

    if (!isTeacher && uploadModal) {
        uploadModal.classList.add("hidden");
    }

    if (
        normalizedRole === "student" ||
        normalizedRole === "teacher"
    ) {
        loadNotifications();
    }
}

function hideAllDashboards() {
    const views = [
        'student-dashboard',
        'teacher-dashboard',
        'admin-dashboard',
        'modules-view',
        'assignments-view',
        'grades-view',
        'profile-view',
        'settings-view',
        'students-view',
        'submissions-view',
        'gradebook-view',
        'teacher-ai-insights-view',
        'teacher-context-view',
        'admin-accounts-view',
        'admin-roster-view',
        'admin-sections-view',
        'admin-data-sources-view',
        'admin-content-safety-view',
        'arena-view',
        'arena-admin-view',
    ];

    views.forEach(id => {
        const el = document.getElementById(id);

        if (el) {
            el.classList.add('hidden');
        }
    });
}

function populateModules() {

    if(currentRole === "teacher"){

        populateTeacherModules();

    }else{

        populateStudentModules();

    }

}


function populateTeacherModules(){

    const container = document.getElementById('modules-grid');

    if(!container) return;

    container.innerHTML = "";


    sampleModules.forEach(mod=>{


        container.innerHTML += `

        <div class="bg-white border border-gray-100 rounded-3xl p-6 card-hover">

            <div class="text-4xl mb-6">
                ${mod.icon}
            </div>


            <div class="font-semibold text-lg">
                ${escapeHTML(mod.title)}
            </div>


            <div class="text-xs uppercase text-gray-400">
                ${mod.type} · ${escapeHTML(mod.subjectName || "Subject unassigned")}
            </div>


            <div class="grid grid-cols-3 gap-2 mt-8">


                <button 
                onclick="viewModule(${Number(mod.id)})"
                class="bg-blue-600 text-white rounded-xl py-2 text-sm">

                Download

                </button>


                <button
                onclick="editModule(${mod.id})"
                class="bg-yellow-500 text-white rounded-xl py-2 text-sm">

                Edit

                </button>


                <button
                onclick="deleteModule(${mod.id})"
                class="bg-red-600 text-white rounded-xl py-2 text-sm">

                Delete

                </button>


            </div>
            <button type="button" onclick="openModuleSubjectEditor(${Number(mod.id)})" class="mt-3 text-sm font-semibold text-blue-700">Change Subject</button>

        </div>

        `;

    });


}

async function editModule(id) {

    const module = sampleModules.find(
        item => Number(item.id) === Number(id)
    );

    if (!module) {
        showMessagePopup(
            "Module Not Found",
            "The selected module could not be found.",
            "error"
        );
        return;
    }

    const newTitle = await showPromptPopup({
        title: "Edit Module Title",
        message:
            "Enter the updated title for this module.",
        defaultValue: module.title,
        confirmText: "Continue",
        required: true
    });

    if (newTitle === null) {
        return;
    }

    const newDescription = await showPromptPopup({
        title: "Edit Module Description",
        message:
            "Update the module description, or leave it blank.",
        defaultValue:
            module.description || "",
        confirmText: "Save Changes",
        multiline: true,
        required: false
    });

    if (newDescription === null) {
        return;
    }

    try {

        const response = await fetch(
            `/module/${id}`,
            {
                method: "PUT",

                headers: {
                    "Content-Type": "application/json"
                },

                body: JSON.stringify({
                    title: newTitle.trim(),
                    description: newDescription.trim(),
                    teacher_id: currentUser.id
                })
            }
        );

        const data = await response.json();

        console.log("Edit response:", data);

        if (!response.ok || !data.success) {

            showMessagePopup(
                "Update Failed",
                data.message || "Module update failed.",
                "error"
            );

            return;
        }

        showMessagePopup(
            "Module Updated",
            "The module was updated successfully.",
            "success"
        );

        await loadDashboard();

        populateModules();

    } catch (error) {

        console.error("Edit module error:", error);

        showMessagePopup(
            "Connection Error",
            "Cannot connect to the server.",
            "error"
        );

    }

}


async function deleteModule(id) {

    if (currentRole !== "teacher") {
        showMessagePopup(
            "Access Denied",
            "Only teacher accounts can delete modules.",
            "error"
        );
        return;
    }

    const module = sampleModules.find(
        item => Number(item.id) === Number(id)
    );

    if (!module) {
        showMessagePopup(
            "Module Not Found",
            "The selected module is no longer available. Please refresh the page.",
            "error"
        );
        return;
    }

    const confirmed = await showConfirmPopup({
        title: "Delete Module?",
        message:
            `Are you sure you want to permanently delete “${module.title}”?\n\n` +
            "Its section assignments, old module grades, and student progress records will be removed. Existing assignments will remain, but they will no longer be linked to this module.",
        confirmText: "Delete Module",
        cancelText: "Cancel",
        type: "delete"
    });

    if (!confirmed) {
        return;
    }

    try {
        const response = await fetch(
            `/module/${encodeURIComponent(id)}` +
            `?teacher_id=${encodeURIComponent(currentUser.id)}`,
            {
                method: "DELETE"
            }
        );

        let data = {};

        try {
            data = await response.json();
        } catch (parseError) {
            console.error(
                "Delete module response parse error:",
                parseError
            );
        }

        if (!response.ok || !data.success) {
            throw new Error(
                data.message ||
                "Module deletion failed."
            );
        }

        sampleModules = sampleModules.filter(
            item => Number(item.id) !== Number(id)
        );

        populateModules();

        await loadDashboard();
        populateModules();

        if (currentRole === "teacher") {
            await populateTeacherContent();
        }

        showMessagePopup(
            "Module Deleted",
            data.message ||
                `“${module.title}” was deleted successfully.`,
            "success"
        );

    } catch (error) {
        console.error(
            "Delete module error:",
            error
        );

        showMessagePopup(
            "Delete Failed",
            error.message ||
                "The module could not be deleted. Please try again.",
            "error"
        );
    }
}

function populateStudentModules() {
    const container = document.getElementById('modules-grid');
    if (!container) return;
    container.innerHTML = '';
    
    sampleModules.forEach(mod => {
        const div = document.createElement('div');
        div.className = "bg-white border border-gray-100 rounded-3xl p-6 card-hover";
        div.innerHTML = `
            <div class="text-4xl mb-6">${mod.icon}</div>
            <div class="font-semibold text-lg leading-tight mb-1">${escapeHTML(mod.title)}</div>
            <div class="text-xs uppercase tracking-widest text-gray-400">${mod.type} · ${escapeHTML(mod.subjectName || "Subject unassigned")}</div>
            
            <div class="mt-8">
                <div class="flex justify-between text-xs mb-2">
                    <span class="text-gray-500">Progress</span>
                    <span class="font-medium">${mod.progress}%</span>
                </div>
                <div class="h-2 bg-gray-100 rounded-full overflow-hidden">
                    <div class="h-2 bg-blue-600 rounded-full" style="width: ${mod.progress}%"></div>
                </div>
            </div>
            
            <div class="grid grid-cols-2 gap-3 mt-8">

    <button
        onclick="openStudentModule(${Number(mod.id)}, ${mod.progress})"
        class="w-full py-3 text-sm border border-gray-200 hover:bg-gray-50 rounded-2xl">

        Continue Learning

    </button>

    <button
        onclick="completeModule(${mod.id})"
        class="w-full py-3 text-sm bg-emerald-600 text-white hover:bg-emerald-700 rounded-2xl">

        Mark Complete

    </button>

</div>
        `;
        container.appendChild(div);
    });
}

let latestTeacherDashboardData = {
    stats: {},
    section_performance: [],
    at_risk_students: []
};

async function populateTeacherContent() {
    const totalStudents=document.getElementById("teacher-total-students");
    const diagnosticCompleted=document.getElementById("teacher-diagnostic-completed");
    const aiProfilesReady=document.getElementById("teacher-ai-profiles-ready");
    [totalStudents,diagnosticCompleted,aiProfilesReady].filter(Boolean).forEach(el=>el.textContent="…");
    try{
        const response=await fetch(`/teacher-students/${currentUser.id}`);
        const data=await response.json();
        if(!response.ok||!data.success) throw new Error(data.message||"Failed to load students.");
        managedStudents=Array.isArray(data.students)?data.students:[];
        const ready=managedStudents.filter(student=>Number(student.diagnostic_completed)===1).length;
        if(totalStudents) totalStudents.textContent=managedStudents.length;
        if(diagnosticCompleted) diagnosticCompleted.textContent=ready;
        if(aiProfilesReady) aiProfilesReady.textContent=ready;
        latestTeacherDashboardData={stats:{total_students:managedStudents.length},section_performance:[],at_risk_students:[]};
    }catch(error){
        console.error("Teacher dashboard error:",error);
        [totalStudents,diagnosticCompleted,aiProfilesReady].filter(Boolean).forEach(el=>el.textContent="—");
    }
    loadTeacherArenaSummary();
}


function renderAtRiskStudents(students) {

    const container =
        document.getElementById(
            "at-risk-students"
        );

    if (!container) return;

    if (
        !Array.isArray(students) ||
        students.length === 0
    ) {

        container.innerHTML = `
            <div class="py-8 text-center">

                <div class="text-4xl mb-3">
                    ✅
                </div>

                <p class="text-sm font-medium text-gray-700">
                    No students at risk
                </p>

                <p class="text-xs text-gray-500 mt-1">
                    Students below 75% will appear here.
                </p>

            </div>
        `;

        return;

    }

    container.innerHTML =
        students
            .map(student => {

                const grade =
                    Number(
                        student.average_grade
                    ) || 0;

                return `
                    <div class="flex items-center justify-between gap-4 border-b border-gray-100 pb-4 last:border-none">

                        <div class="min-w-0">

                            <div class="font-semibold text-gray-900 truncate">
                                ${escapeHTML(
                                    student.student_name
                                )}
                            </div>

                            <div class="text-xs text-gray-500 mt-1">
                                ${escapeHTML(
                                    student.section_name
                                )}
                                • ${grade}% average
                            </div>

                        </div>

                        <button
                            type="button"
                            onclick="navigateTo('students')"
                            class="shrink-0 text-xs bg-rose-100 hover:bg-rose-200 text-rose-600 px-4 py-2 rounded-2xl font-medium"
                        >
                            View Student
                        </button>

                    </div>
                `;

            })
            .join("");

}


function renderTeacherPerformanceChart(
    sectionPerformance
) {

    const canvas =
        document.getElementById(
            "classPerfChart"
        );

    if (
        !canvas ||
        typeof Chart === "undefined"
    ) {
        return;
    }

    let emptyMessage =
        document.getElementById(
            "class-performance-empty"
        );

    if (!emptyMessage) {

        emptyMessage =
            document.createElement("div");

        emptyMessage.id =
            "class-performance-empty";

        emptyMessage.className =
            "hidden py-10 text-center text-sm text-gray-500";

        canvas.insertAdjacentElement(
            "afterend",
            emptyMessage
        );

    }

    const normalizedSections =
        Array.isArray(sectionPerformance)
            ? sectionPerformance.map(section => ({
                ...section,
                average_grade:
                    section.average_grade !== null &&
                    Number.isFinite(Number(section.average_grade))
                        ? Number(section.average_grade)
                        : null
            }))
            : [];

    const hasAnyGrade =
        normalizedSections.some(
            section =>
                section.average_grade !== null
        );

    const oldChart =
        Chart.getChart(canvas);

    if (oldChart) {
        oldChart.destroy();
    }

    /*
        Wala pang grades
    */

    if (!hasAnyGrade) {

        canvas.classList.add("hidden");

        emptyMessage.classList.remove(
            "hidden"
        );

        emptyMessage.innerHTML = `
            <div class="text-4xl mb-3">
                📊
            </div>

            <p class="font-medium text-gray-700">
                No grade data yet
            </p>

            <p class="text-xs text-gray-500 mt-1">
                Section performance will appear after grades are recorded.
            </p>
        `;

        return;

    }

    canvas.classList.remove("hidden");

    emptyMessage.classList.add("hidden");

    createOrReplaceChart(
        canvas,
        {
            type: "bar",

            data: {
                labels:
                    normalizedSections.map(
                        section =>
                            section.section_name
                    ),

                datasets: [
                    {
                        label:
                            "Average Grade",

                        data:
                            normalizedSections.map(
                                section =>
                                    section.average_grade
                            ),

                        backgroundColor:
                            "#3b82f6"
                    }
                ]
            },

            options: {

                responsive: true,

                plugins: {
                    legend: {
                        display: false
                    }
                },

                scales: {
                    y: {
                        beginAtZero: true,
                        max: 100
                    }
                }

            }
        }
    );

}
function createOrReplaceChart(canvas, config) {

    if (!canvas || typeof Chart === "undefined") {
        return null;
    }

    const existingChart = Chart.getChart(canvas);

    if (existingChart) {
        existingChart.destroy();
    }

    return new Chart(canvas, config);
}

function initCharts() {

    if (typeof Chart === "undefined") {
        console.warn(
            "Chart.js did not load. The app will continue without charts."
        );
        return;
    }

    if (currentRole === "student") {

        // Dynamic na ang Grade Progress chart.
        // loadStudentOfficialGrades() ang kumukuha at nagre-render
        // ng totoong official grades mula sa database.
        return;

    } else if (currentRole === "teacher") {

    // Dynamic na ang teacher chart.
    // populateTeacherContent() bahala na siya dito ASIHWEIDASIUHDAS NYE NYE
    return;

} else {

        const enrollCtx =
            document.getElementById("enrollmentChart");

        createOrReplaceChart(enrollCtx, {
            type: "line",

            data: {
                labels: [
                    "Jan",
                    "Feb",
                    "Mar",
                    "Apr",
                    "May",
                    "Jun"
                ],

                datasets: [{
                    label: "New Enrollments",
                    data: [120, 210, 180, 310, 290, 420],
                    borderColor: "#22c55e",
                    tension: 0.35
                }]
            },

            options: {
                plugins: {
                    legend: {
                        display: false
                    }
                }
            }
        });
    }
}

let confirmPopupResolver = null;


function showConfirmPopup({
    title = "Confirmation",
    message = "Are you sure you want to continue?",
    confirmText = "Continue",
    cancelText = "Cancel",
    type = "info"
}) {

    const popup =
        document.getElementById("confirm-popup");

    const popupBox =
        document.getElementById(
            "confirm-popup-box"
        );

    const titleElement =
        document.getElementById(
            "confirm-popup-title"
        );

    const messageElement =
        document.getElementById(
            "confirm-popup-message"
        );

    const iconElement =
        document.getElementById(
            "confirm-popup-icon"
        );

    const confirmButton =
        document.getElementById(
            "confirm-popup-confirm"
        );

    const cancelButton =
        document.getElementById(
            "confirm-popup-cancel"
        );

    if (
        !popup ||
        !titleElement ||
        !messageElement ||
        !iconElement ||
        !confirmButton ||
        !cancelButton
    ) {
        return Promise.resolve(false);
    }

    titleElement.textContent = title;
    messageElement.textContent = message;

    confirmButton.textContent =
        confirmText;

    cancelButton.textContent =
        cancelText;

    if (type === "delete") {

        iconElement.innerHTML =
            `<i class="fa-solid fa-trash-can"></i>`;

        iconElement.className =
            "w-12 h-12 shrink-0 rounded-2xl bg-red-100 text-red-600 flex items-center justify-center text-xl";

        confirmButton.className =
            "py-3 bg-red-600 hover:bg-red-700 text-white rounded-2xl font-semibold transition-all";

    } else if (type === "danger") {

        iconElement.innerHTML =
            `<i class="fa-solid fa-right-from-bracket"></i>`;

        iconElement.className =
            "w-12 h-12 shrink-0 rounded-2xl bg-red-100 text-red-600 flex items-center justify-center text-xl";

        confirmButton.className =
            "py-3 bg-red-600 hover:bg-red-700 text-white rounded-2xl font-semibold transition-all";

    } else if (type === "warning") {

        iconElement.innerHTML =
            `<i class="fa-solid fa-triangle-exclamation"></i>`;

        iconElement.className =
            "w-12 h-12 shrink-0 rounded-2xl bg-amber-100 text-amber-600 flex items-center justify-center text-xl";

        confirmButton.className =
            "py-3 bg-amber-500 hover:bg-amber-600 text-white rounded-2xl font-semibold transition-all";

    } else if (type === "quiz") {

    iconElement.innerHTML =
        `<i class="fa-solid fa-brain"></i>`;

    iconElement.className =
        "w-12 h-12 shrink-0 rounded-2xl bg-violet-100 text-violet-600 flex items-center justify-center text-xl";

    confirmButton.className =
        "py-3 bg-violet-600 hover:bg-violet-700 text-white rounded-2xl font-semibold transition-all";

} else if (type === "notification") {

    iconElement.innerHTML =
        `<i class="fa-solid fa-key"></i>`;

    iconElement.className =
        "w-12 h-12 shrink-0 rounded-2xl bg-amber-100 text-amber-600 flex items-center justify-center text-xl";

    confirmButton.className =
        "py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-2xl font-semibold transition-all";

} else {

        iconElement.innerHTML =
            `<i class="fa-solid fa-circle-question"></i>`;

        iconElement.className =
            "w-12 h-12 shrink-0 rounded-2xl bg-blue-100 text-blue-600 flex items-center justify-center text-xl";

        confirmButton.className =
            "py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-2xl font-semibold transition-all";

    }

    popup.classList.remove("hidden");

    popup.classList.remove(
        "popup-backdrop-enter"
    );

    popupBox.classList.remove(
        "popup-enter"
    );

    void popup.offsetWidth;

    popup.classList.add(
        "popup-backdrop-enter"
    );

    popupBox.classList.add(
        "popup-enter"
    );

    return new Promise(resolve => {

        confirmPopupResolver = resolve;

        confirmButton.onclick = () => {
            closeConfirmPopup(true);
        };

        cancelButton.onclick = () => {
            closeConfirmPopup(false);
        };

    });

}


function closeConfirmPopup(result = false) {

    const popup =
        document.getElementById(
            "confirm-popup"
        );

    if (popup) {
        popup.classList.add("hidden");
    }

    if (confirmPopupResolver) {

        confirmPopupResolver(result);

        confirmPopupResolver = null;

    }

}


function showMessagePopup(
    title,
    message,
    type = "success"
) {

    const popup =
        document.getElementById(
            "message-popup"
        );

    const popupBox =
        document.getElementById(
            "message-popup-box"
        );

    const titleElement =
        document.getElementById(
            "message-popup-title"
        );

    const messageElement =
        document.getElementById(
            "message-popup-text"
        );

    const iconElement =
        document.getElementById(
            "message-popup-icon"
        );

    const button =
        document.getElementById(
            "message-popup-button"
        );

    if (
        !popup ||
        !titleElement ||
        !messageElement ||
        !iconElement ||
        !button
    ) {
        return;
    }

    titleElement.textContent = title;
    messageElement.textContent = message;

    if (type === "error") {

        iconElement.innerHTML =
            `<i class="fa-solid fa-xmark"></i>`;

        iconElement.className =
            "w-12 h-12 shrink-0 rounded-2xl bg-red-100 text-red-600 flex items-center justify-center text-xl";

        button.className =
            "mt-7 w-full py-3 bg-red-600 hover:bg-red-700 text-white rounded-2xl font-semibold transition-all";

    } else if (type === "warning") {

        iconElement.innerHTML =
            `<i class="fa-solid fa-triangle-exclamation"></i>`;

        iconElement.className =
            "w-12 h-12 shrink-0 rounded-2xl bg-amber-100 text-amber-600 flex items-center justify-center text-xl";

        button.className =
            "mt-7 w-full py-3 bg-amber-500 hover:bg-amber-600 text-white rounded-2xl font-semibold transition-all";

    } else if (type === "success") {

        iconElement.innerHTML =
            `<i class="fa-solid fa-check"></i>`;

        iconElement.className =
            "w-12 h-12 shrink-0 rounded-2xl bg-emerald-100 text-emerald-600 flex items-center justify-center text-xl";

        button.className =
            "mt-7 w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl font-semibold transition-all";

    } else {

        iconElement.innerHTML =
            `<i class="fa-solid fa-circle-info"></i>`;

        iconElement.className =
            "w-12 h-12 shrink-0 rounded-2xl bg-blue-100 text-blue-600 flex items-center justify-center text-xl";

        button.className =
            "mt-7 w-full py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-2xl font-semibold transition-all";

    }

    popup.classList.remove("hidden");

    popup.classList.remove(
        "popup-backdrop-enter"
    );

    popupBox.classList.remove(
        "popup-enter"
    );

    void popup.offsetWidth;

    popup.classList.add(
        "popup-backdrop-enter"
    );

    popupBox.classList.add(
        "popup-enter"
    );

}


function closeMessagePopup() {

    const popup =
        document.getElementById(
            "message-popup"
        );

    if (popup) {
        popup.classList.add("hidden");
    }

}


function showLegacyAlert(message) {

    const original = String(message || "");
    const cleaned = original
        .replace(/^[✅❌⚠️🛎️]+\s*/u, "")
        .trim();

    const lower = cleaned.toLowerCase();

    let title = "Notice";
    let type = "info";

    if (
        original.includes("❌") ||
        /failed|cannot|error|invalid|denied/.test(lower)
    ) {
        title = "Action Failed";
        type = "error";

    } else if (
        /required|please|only teachers|must contain|not found|no file/.test(lower)
    ) {
        title = "Please Check";
        type = "warning";

    } else if (
        original.includes("✅") ||
        /success|updated|created|completed|saved/.test(lower)
    ) {
        title = "Success";
        type = "success";
    }

    showMessagePopup(
        title,
        cleaned || "The action was completed.",
        type
    );
}


let promptPopupResolver = null;

function showPromptPopup({
    title = "Enter Information",
    message = "",
    defaultValue = "",
    placeholder = "",
    confirmText = "Save",
    cancelText = "Cancel",
    multiline = false,
    inputType = "text",
    required = false,
    minLength = 0
} = {}) {

    const popup =
        document.getElementById(
            "prompt-popup"
        );

    const popupBox =
        document.getElementById(
            "prompt-popup-box"
        );

    const titleElement =
        document.getElementById(
            "prompt-popup-title"
        );

    const messageElement =
        document.getElementById(
            "prompt-popup-message"
        );

    const input =
        document.getElementById(
            "prompt-popup-input"
        );

    const textarea =
        document.getElementById(
            "prompt-popup-textarea"
        );

    const errorElement =
        document.getElementById(
            "prompt-popup-error"
        );

    const confirmButton =
        document.getElementById(
            "prompt-popup-confirm"
        );

    const cancelButton =
        document.getElementById(
            "prompt-popup-cancel"
        );

    if (
        !popup ||
        !popupBox ||
        !titleElement ||
        !messageElement ||
        !input ||
        !textarea ||
        !errorElement ||
        !confirmButton ||
        !cancelButton
    ) {
        return Promise.resolve(null);
    }

    titleElement.textContent = title;
    messageElement.textContent = message;
    confirmButton.textContent = confirmText;
    cancelButton.textContent = cancelText;

    input.classList.toggle(
        "hidden",
        multiline
    );

    textarea.classList.toggle(
        "hidden",
        !multiline
    );

    const field = multiline
        ? textarea
        : input;

    input.type = inputType;
    field.value = String(defaultValue || "");
    field.placeholder = placeholder;

    errorElement.textContent = "";
    errorElement.classList.add("hidden");

    popup.classList.remove("hidden");
    popupBox.classList.remove("popup-enter");
    void popupBox.offsetWidth;
    popupBox.classList.add("popup-enter");

    const submitValue = () => {
        const value = field.value;
        const trimmedValue = value.trim();

        if (required && !trimmedValue) {
            errorElement.textContent =
                "This field is required.";
            errorElement.classList.remove(
                "hidden"
            );
            field.focus();
            return;
        }

        if (
            Number(minLength) > 0 &&
            trimmedValue.length < Number(minLength)
        ) {
            errorElement.textContent =
                `Please enter at least ${minLength} characters.`;
            errorElement.classList.remove(
                "hidden"
            );
            field.focus();
            return;
        }

        closePromptPopup(value);
    };

    return new Promise(resolve => {
        promptPopupResolver = resolve;

        confirmButton.onclick =
            submitValue;

        cancelButton.onclick = () => {
            closePromptPopup(null);
        };

        field.onkeydown = event => {
            if (
                !multiline &&
                event.key === "Enter"
            ) {
                event.preventDefault();
                submitValue();
            }

            if (
                event.key === "Escape"
            ) {
                closePromptPopup(null);
            }
        };

        setTimeout(() => {
            field.focus();
            field.select();
        }, 30);
    });
}


function closePromptPopup(value = null) {

    const popup =
        document.getElementById(
            "prompt-popup"
        );

    if (popup) {
        popup.classList.add("hidden");
    }

    if (promptPopupResolver) {
        promptPopupResolver(value);
        promptPopupResolver = null;
    }
}


function readAiceeSettings() {
    try {
        const saved = JSON.parse(localStorage.getItem(AICEE_SETTINGS_KEY) || "{}");
        aiceeSettings = {
            ...defaultAiceeSettings,
            ...saved
        };
    } catch (error) {
        console.warn("Settings could not be read:", error);
        aiceeSettings = { ...defaultAiceeSettings };
    }

    return aiceeSettings;
}

function resolveTheme(theme) {
    if (theme !== "system") return theme;

    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
}

function applyAiceeSettings() {
    const root = document.documentElement;
    const body = document.body;
    const resolvedTheme = resolveTheme(aiceeSettings.theme);

    root.dataset.theme = resolvedTheme;
    root.dataset.themePreference = aiceeSettings.theme;
    root.dataset.accent = aiceeSettings.accent;
    root.dataset.animations = aiceeSettings.animations ? "on" : "off";
    root.dataset.loginAnimation = aiceeSettings.loginAnimation ? "on" : "off";

    if (body) {
        body.classList.toggle("aicee-compact", Boolean(aiceeSettings.compact));
    }

    if (typeof Chart !== "undefined") {
        Chart.defaults.color = resolvedTheme === "dark" ? "#9aa8bd" : "#64748b";
        Chart.defaults.borderColor = resolvedTheme === "dark" ? "#263247" : "#e7ebf2";

        if (Chart.instances) {
            Object.values(Chart.instances).forEach(chart => {
                try {
                    chart.update("none");
                } catch (error) {
                    console.warn("Chart theme refresh skipped:", error);
                }
            });
        }
    }

    syncSettingsControls();
}

function saveAiceeSettings() {
    localStorage.setItem(AICEE_SETTINGS_KEY, JSON.stringify(aiceeSettings));
    applyAiceeSettings();

    const status = document.getElementById("settings-save-status");
    if (status) {
        status.innerHTML = `<i class="fa-solid fa-circle-check"></i> Settings saved`;
        status.classList.add("settings-saved-pulse");
        setTimeout(() => status.classList.remove("settings-saved-pulse"), 500);
    }
}

function syncSettingsControls() {
    document.querySelectorAll("[data-theme-choice]").forEach(button => {
        button.classList.toggle("is-selected", button.dataset.themeChoice === aiceeSettings.theme);
    });

    document.querySelectorAll("[data-accent-choice]").forEach(button => {
        button.classList.toggle("is-selected", button.dataset.accentChoice === aiceeSettings.accent);
    });

    const animations = document.getElementById("setting-animations");
    const compact = document.getElementById("setting-compact");
    const loginAnimation = document.getElementById("setting-login-animation");

    if (animations) animations.checked = Boolean(aiceeSettings.animations);
    if (compact) compact.checked = Boolean(aiceeSettings.compact);
    if (loginAnimation) loginAnimation.checked = Boolean(aiceeSettings.loginAnimation);
}

function setThemePreference(theme) {
    if (!["light", "dark", "system"].includes(theme)) return;
    aiceeSettings.theme = theme;
    saveAiceeSettings();
}

function setAccentPreference(accent) {
    if (!["blue", "violet", "emerald", "rose", "amber"].includes(accent)) return;
    aiceeSettings.accent = accent;
    saveAiceeSettings();
}

function setBooleanSetting(key, value) {
    if (!["animations", "compact", "loginAnimation"].includes(key)) return;
    aiceeSettings[key] = Boolean(value);
    saveAiceeSettings();
}

async function resetAiceeSettings() {
    const confirmed = await showConfirmPopup({
        title: "Reset Appearance Settings?",
        message: "Your theme, accent color, spacing, and animation preferences will return to their defaults.",
        confirmText: "Reset Settings",
        cancelText: "Keep Current",
        type: "warning"
    });

    if (!confirmed) return;

    aiceeSettings = { ...defaultAiceeSettings };
    saveAiceeSettings();

    showMessagePopup(
        "Settings Reset",
        "Your AICEE appearance settings are back to their defaults.",
        "success"
    );
}

function setActiveSidebarPage(page) {
    document.querySelectorAll(".sidebar-link").forEach(link => {
        const onclick = link.getAttribute("onclick") || "";
        const isActive = onclick.includes(`navigateTo('${page}')`) || onclick.includes(`navigateTo(\"${page}\")`);
        link.classList.toggle("is-active", isActive);
    });
}

let aiceeSpeechTypingTimer = null;
let aiceeSpeechHoldTimer = null;

function speakAicee(message, options = {}) {
    const bubble = document.getElementById("aicee-speech-bubble");
    const text = document.getElementById("aicee-speech-text");

    if (!bubble || !text || !message) return;

    const {
        hold = 3200,
        type = true
    } = options;

    if (aiceeSpeechTypingTimer) {
        clearInterval(aiceeSpeechTypingTimer);
        aiceeSpeechTypingTimer = null;
    }

    if (aiceeSpeechHoldTimer) {
        clearTimeout(aiceeSpeechHoldTimer);
        aiceeSpeechHoldTimer = null;
    }

    bubble.classList.add("is-speaking");
    bubble.classList.remove("is-resting");

    const finalMessage = String(message);

    if (!type || !aiceeSettings.animations) {
        text.textContent = finalMessage;
    } else {
        text.textContent = "";
        let index = 0;

        aiceeSpeechTypingTimer = setInterval(() => {
            index += 1;
            text.textContent = finalMessage.slice(0, index);

            if (index >= finalMessage.length) {
                clearInterval(aiceeSpeechTypingTimer);
                aiceeSpeechTypingTimer = null;
            }
        }, 18);
    }

    if (hold > 0) {
        aiceeSpeechHoldTimer = setTimeout(() => {
            bubble.classList.remove("is-speaking");
            bubble.classList.add("is-resting");
        }, hold);
    }
}

function setupAiceeMascotInteractions() {
    const username = document.getElementById("username");
    const password = document.getElementById("password");
    const submit = document.getElementById("login-submit-button");
    const forgot = document.querySelector('.login-text-button[onclick*="showForgotPasswordModal"]');

    if (username && username.dataset.aiceeSpeechReady !== "true") {
        username.dataset.aiceeSpeechReady = "true";
        username.addEventListener("focus", () => {
            speakAicee("Enter your username here.");
        });
    }

    if (password && password.dataset.aiceeSpeechReady !== "true") {
        password.dataset.aiceeSpeechReady = "true";
        password.addEventListener("focus", () => {
            speakAicee("Your password stays private. 🔐");
        });
    }

    if (submit && submit.dataset.aiceeSpeechReady !== "true") {
        submit.dataset.aiceeSpeechReady = "true";
        submit.addEventListener("mouseenter", () => {
            if (!submit.disabled) {
                speakAicee("Ready? I’ll check your account when you sign in. ✨", { hold: 2400 });
            }
        });
    }

    if (forgot && forgot.dataset.aiceeSpeechReady !== "true") {
        forgot.dataset.aiceeSpeechReady = "true";
        forgot.addEventListener("mouseenter", () => {
            speakAicee("Forgot it? No worries — we can recover your account.", { hold: 2600 });
        });
    }

    setTimeout(() => {
        speakAicee("Hi! I’m AIcee. Ready to continue learning? 👋", { hold: 4300 });
    }, 450);
}

function toggleLoginPassword() {
    const input = document.getElementById("password");
    const button = document.getElementById("login-password-toggle");

    if (!input || !button) return;

    const show = input.type === "password";
    input.type = show ? "text" : "password";
    button.innerHTML = show
        ? `<i class="fa-regular fa-eye-slash"></i>`
        : `<i class="fa-regular fa-eye"></i>`;
    button.setAttribute("aria-label", show ? "Hide password" : "Show password");

    // AIcee gives the password field some privacy in real-time 3D.
    if (show) {
        speakAicee("Oh! I’ll look away while your password is visible. 🙈", { hold: 4200 });
        window.AIcee3D?.turnAway?.();
    } else {
        speakAicee("All clear — I’m looking back now! 👀", { hold: 3200 });
        window.AIcee3D?.turnBack?.();
    }
}

function shakeLoginCard() {
    const card = document.querySelector(".login-card");
    if (!card || !aiceeSettings.animations) return;

    card.classList.remove("login-shake");
    void card.offsetWidth;
    card.classList.add("login-shake");
}

function setupLoginKeyboard() {
    ["username", "password"].forEach(id => {
        const input = document.getElementById(id);
        if (!input || input.dataset.enterReady === "true") return;

        input.dataset.enterReady = "true";
        input.addEventListener("keydown", event => {
            if (event.key === "Enter") {
                event.preventDefault();
                login();
            }
        });
    });
}

function enhanceInteractiveElements() {
    document.querySelectorAll("button").forEach(button => {
        if (button.dataset.rippleReady === "true") return;
        button.dataset.rippleReady = "true";
        button.classList.add("aicee-button-motion");

        button.addEventListener("pointerdown", event => {
            if (!aiceeSettings.animations || button.disabled) return;

            const rect = button.getBoundingClientRect();
            const ripple = document.createElement("span");
            const size = Math.max(rect.width, rect.height) * 1.2;

            ripple.className = "aicee-ripple";
            ripple.style.width = `${size}px`;
            ripple.style.height = `${size}px`;
            ripple.style.left = `${event.clientX - rect.left - size / 2}px`;
            ripple.style.top = `${event.clientY - rect.top - size / 2}px`;

            button.appendChild(ripple);
            setTimeout(() => ripple.remove(), 650);
        });
    });
}


function enhanceVfxSurfaces() {
    if (!aiceeSettings.animations) return;

    document
        .querySelectorAll(
            ".aicee-panel, .login-card, #ai-modal .modal"
        )
        .forEach(surface => {
            if (surface.dataset.vfxReady === "true") return;

            surface.dataset.vfxReady = "true";
            surface.classList.add("aicee-vfx-surface");

            surface.addEventListener("pointermove", event => {
                if (!aiceeSettings.animations) return;

                const rect =
                    surface.getBoundingClientRect();

                const x =
                    ((event.clientX - rect.left) /
                        Math.max(rect.width, 1)) *
                    100;

                const y =
                    ((event.clientY - rect.top) /
                        Math.max(rect.height, 1)) *
                    100;

                surface.style.setProperty(
                    "--aicee-vfx-x",
                    `${x}%`
                );

                surface.style.setProperty(
                    "--aicee-vfx-y",
                    `${y}%`
                );
            });
        });
}

function initializeAiceeVfx() {
    enhanceVfxSurfaces();

    document
        .documentElement
        .classList
        .add("aicee-vfx-loaded");
}

function initializeAiceeExperience() {
    readAiceeSettings();
    applyAiceeSettings();
    setupLoginKeyboard();
    setupAiceeMascotInteractions();
    enhanceInteractiveElements();
    initializeAiceeVfx();

    if (window.matchMedia) {
        const media = window.matchMedia("(prefers-color-scheme: dark)");
        const listener = () => {
            if (aiceeSettings.theme === "system") applyAiceeSettings();
        };

        if (typeof media.addEventListener === "function") {
            media.addEventListener("change", listener);
        }
    }

    const observer = new MutationObserver(() => {
        enhanceInteractiveElements();
        enhanceVfxSurfaces();
    });

    observer.observe(
        document.body,
        {
            childList: true,
            subtree: true
        }
    );
}


async function login() {

    const usernameInput =
        document.getElementById("username");

    const passwordInput =
        document.getElementById("password");

    const errorBox =
        document.getElementById("login-error");

    const submitButton =
        document.getElementById("login-submit-button");

    const buttonContent =
        document.getElementById("login-button-content");

    const buttonLoading =
        document.getElementById("login-button-loading");

    if (!usernameInput || !passwordInput || !errorBox) {
        console.error(
            "Login form elements are missing."
        );
        return;
    }

    const username =
        usernameInput.value.trim();

    const password =
        passwordInput.value;

    errorBox.textContent = "";

    if (submitButton) submitButton.disabled = true;
    if (buttonContent) buttonContent.classList.add("hidden");
    if (buttonLoading) {
        buttonLoading.classList.remove("hidden");
        buttonLoading.classList.add("flex");
    }

    speakAicee("Checking your account… one moment. ✨", { hold: 0 });
    window.AIcee3D?.setBusy?.(true);

    let data;

    const restoreLoginButton = () => {
        if (submitButton) submitButton.disabled = false;
        if (buttonContent) buttonContent.classList.remove("hidden");
        if (buttonLoading) {
            buttonLoading.classList.add("hidden");
            buttonLoading.classList.remove("flex");
        }
    };

    try {

        const response = await fetch(
            "/login",
            {
                method: "POST",

                headers: {
                    "Content-Type":
                        "application/json"
                },

                body: JSON.stringify({
                    username,
                    password
                })
            }
        );

        data = await response.json();

        if (!response.ok || !data.success) {

            errorBox.textContent =
                "❌ " +
                (
                    data.message ||
                    "Invalid sign-in details"
                );

            restoreLoginButton();
            speakAicee("Hmm, that sign-in didn’t work. Check your sign-in details and try again.", { hold: 4600 });
            window.AIcee3D?.setBusy?.(false);
            window.AIcee3D?.sad?.();
            shakeLoginCard();
            return;
        }

    } catch (error) {

        console.error(
            "Login request error:",
            error
        );

        errorBox.textContent =
            "Cannot connect to the backend server.";

        restoreLoginButton();
        speakAicee("I can’t reach the server right now. Check the backend, then try again.", { hold: 4600 });
        window.AIcee3D?.setBusy?.(false);
        window.AIcee3D?.sad?.();
        shakeLoginCard();
        return;
    }

    if (!data.token) {
        errorBox.textContent =
            "Login succeeded without a secure session token.";
        restoreLoginButton();
        speakAicee("Your account responded, but the secure session could not start. Please try again.", { hold: 4600 });
        window.AIcee3D?.setBusy?.(false);
        window.AIcee3D?.sad?.();
        return;
    }

    localStorage.setItem(
        AICEE_TOKEN_KEY,
        data.token
    );

    currentUser.id =
        data.user.id;

    currentUser.name =
        data.user.name || "";

    currentUser.email =
        data.user.email || "";

    currentUser.student_number = data.user.student_number || "";
    currentUser.grade_level = data.user.grade_level || "";
    currentUser.email_verified = Boolean(data.user.email_verified);
    currentUser.password_login_enabled = data.user.password_login_enabled !== false;
    currentUser.google_linked = Boolean(data.user.google_linked);

    currentUser.role =
        String(
            data.user.role || "student"
        )
            .trim()
            .toLowerCase();

    currentUser.bio =
        data.user.bio || "";

    currentUser.diagnostic_completed =
        Number(
            data.user.diagnostic_completed
        ) || 0;

    currentUser.must_change_password =
    Number(data.user.must_change_password) || 0;   

    localStorage.setItem(
        "user",
        JSON.stringify(currentUser)
    );

    if (
    currentUser.must_change_password === 1
) {

    document
        .getElementById("login-page")
        .classList.add("hidden");

    document
        .getElementById("main-app")
        .classList.add("hidden");

    window.AIcee3D?.setBusy?.(false);
    window.AIcee3D?.reset?.();
    openFirstLoginPasswordModal();
    restoreLoginButton();

    return;
}

    try {

        const loginPage =
            document.getElementById(
                "login-page"
            );

        const mainApp =
            document.getElementById(
                "main-app"
            );

        if (!loginPage || !mainApp) {
            throw new Error(
                "Login page or main application container is missing."
            );
        }

        window.AIcee3D?.setBusy?.(false);

        const loginFirstName = String(currentUser.name || "Student")
            .trim()
            .split(/\s+/)[0] || "Student";

        speakAicee(`Welcome back, ${loginFirstName}! Let’s make progress today. 🎉`, { hold: 0 });
        window.AIcee3D?.success?.();

        // Give the mascot a brief visible success reaction before entering AICEE.
        if (window.AIcee3D?.isReady?.() && aiceeSettings.animations) {
            await new Promise(resolve => setTimeout(resolve, 650));
        }

        loginPage.classList.add(
            "hidden"
        );

        mainApp.classList.remove(
            "hidden"
        );

        createSidebar(
            currentUser.role
        );

        switchRole(
            currentUser.role
        );

        populateProfile();

        await loadDashboard();
        if (currentUser.role === "student") await loadDiagnosticProfileData();

        initCharts();

        await checkDiagnosticQuiz();
        if (window.location.pathname === "/ai-assistant") await openAIAssistant(true);
        restoreLoginButton();

    } catch (error) {

        console.error(
            "Post-login initialization error:",
            error
        );

        errorBox.textContent =
            "Login succeeded, but the dashboard failed to initialize.";

        const loginPage =
            document.getElementById(
                "login-page"
            );

        const mainApp =
            document.getElementById(
                "main-app"
            );

        if (mainApp) {
            mainApp.classList.add(
                "hidden"
            );
        }

        if (loginPage) {
            loginPage.classList.remove(
                "hidden"
            );
        }

        restoreLoginButton();
        window.AIcee3D?.sad?.();
        shakeLoginCard();
    }
}

function initializeGoogleIdentity() {
    const configuredClientId = String(document.querySelector('meta[name="aicee-google-client-id"]')?.content || "").trim();
    if (!configuredClientId) {
        const help = document.getElementById("google-login-help");
        if (help) help.textContent = "Google sign-in will appear after the school configures its Google client ID.";
        const slot = document.getElementById(googleButtonSlotId);
        if (slot) slot.innerHTML = '<p class="text-xs text-amber-700 text-center">Google linking is not configured yet. Ask the AICEE administrator to finish Google setup.</p>';
        return false;
    }
    if (!window.google?.accounts?.id) {
        if (googleIdentityRetry < 20) {
            googleIdentityRetry += 1;
            setTimeout(initializeGoogleIdentity, 500);
        } else {
            const slot = document.getElementById(googleButtonSlotId);
            if (slot) slot.innerHTML = '<p class="text-xs text-amber-700 text-center">Google could not load. Check your connection or try again later.</p>';
        }
        return false;
    }
    if (!googleIdentityReady) {
        window.google.accounts.id.initialize({
            client_id: configuredClientId,
            callback: handleGoogleAuthCredential,
            auto_select: false,
            cancel_on_tap_outside: true,
            use_fedcm_for_prompt: true
        });
        googleIdentityReady = true;
    }
    let button = document.getElementById("google-auth-button");
    if (!button) {
        button = document.createElement("div");
        button.id = "google-auth-button";
    }
    if (!button.dataset.rendered) {
        window.google.accounts.id.renderButton(button, {
            type: "standard", theme: "outline", size: "large", shape: "pill",
            text: "continue_with", width: 280, logo_alignment: "left"
        });
        button.dataset.rendered = "true";
    }
    const home = document.getElementById(googleButtonSlotId) || document.getElementById("google-auth-home-slot");
    if (home && !button.parentElement) home.appendChild(button);
    return true;
}

function placeGoogleButton(slotId, mode) {
    googleAuthMode = mode;
    googleButtonSlotId = slotId;
    initializeGoogleIdentity();
    const button = document.getElementById("google-auth-button");
    const slot = document.getElementById(slotId);
    if (button && slot && button.parentElement !== slot) slot.appendChild(button);
    const help = document.getElementById("google-login-help");
    if (help) help.textContent = "Google sign-in is available after your student account is activated and linked.";
}

let digitalActivationToken = "";

function openStudentActivationModal(link = null) {
    const modal = document.getElementById("student-activation-modal");
    const form = document.getElementById("student-activation-form");
    const status = document.getElementById("activation-status");
    activationGoogleCredential = "";
    form?.reset();
    digitalActivationToken = link?.token || "";
    const codeField = document.getElementById("activation-one-time-code");
    if (codeField) {
        codeField.required = !digitalActivationToken;
        codeField.parentElement.hidden = Boolean(digitalActivationToken);
    }
    if (link) document.getElementById("activation-student-number").value = link.studentNumber;
    if (status) status.textContent = "";
    placeGoogleButton("activation-google-slot", "activation");
    modal?.classList.remove("hidden");
    document.getElementById("activation-student-number")?.focus();
}

function closeStudentActivationModal() {
    document.getElementById("student-activation-modal")?.classList.add("hidden");
    document.getElementById("student-activation-form")?.reset();
    activationGoogleCredential = "";
    digitalActivationToken = "";
    placeGoogleButton("google-auth-home-slot", "login");
}

async function submitStudentActivation(event) {
    event.preventDefault();
    return activateStudentAccount("");
}

async function activateStudentAccount(googleCredential) {
    const studentNumber = document.getElementById("activation-student-number")?.value.trim() || "";
    const activationCode = document.getElementById("activation-one-time-code")?.value.trim() || "";
    const password = document.getElementById("activation-password")?.value || "";
    const status = document.getElementById("activation-status");
    const submit = document.getElementById("activation-submit");
    const credential = googleCredential || activationGoogleCredential;
    if (!studentNumber || (!activationCode && !digitalActivationToken) || (!password && !credential)) {
        if (status) {
            status.className = "text-sm min-h-5 text-rose-600";
            status.textContent = !studentNumber || (!activationCode && !digitalActivationToken)
                ? "Enter the Student Number and one-time code from your card."
                : "Create a password or use the Google button below.";
        }
        return;
    }
    if (password && password.length < 8) {
        if (status) {
            status.className = "text-sm min-h-5 text-rose-600";
            status.textContent = "Use a password with at least 8 characters.";
        }
        return;
    }
    if (submit) submit.disabled = true;
    if (status) {
        status.className = "text-sm min-h-5 text-blue-600";
        status.textContent = "Checking your roster card…";
    }
    try {
        const payload = { student_number: studentNumber };
        if (digitalActivationToken) payload.activation_token = digitalActivationToken;
        else payload.activation_code = activationCode;
        if (password) payload.password = password;
        if (credential) payload.google_credential = credential;
        const response = await fetch("/auth/student/activate", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload)
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || "Could not activate this account.");
        document.getElementById("student-activation-modal")?.classList.add("hidden");
        activationGoogleCredential = "";
        digitalActivationToken = "";
        await completeExternalLogin(data);
    } catch (error) {
        if (status) {
            status.className = "text-sm min-h-5 text-rose-600";
            status.textContent = error.message || "Activation could not be completed. Check the card or ask your adviser.";
        }
    } finally {
        if (submit) submit.disabled = false;
    }
}

async function completeExternalLogin(data) {
    if (!data?.token || !data?.user) throw new Error("The secure AICEE session could not be started.");
    currentUser = {
        ...currentUser,
        ...data.user,
        role: String(data.user.role || "student").trim().toLowerCase(),
        student_number: data.user.student_number || "",
        grade_level: data.user.grade_level || "",
        email: data.user.email || "",
        email_verified: Boolean(data.user.email_verified),
        google_linked: Boolean(data.user.google_linked),
        password_login_enabled: data.user.password_login_enabled !== false,
        must_change_password: Number(data.user.must_change_password) || 0
    };
    localStorage.setItem(AICEE_TOKEN_KEY, data.token);
    localStorage.setItem("user", JSON.stringify(currentUser));
    if (currentUser.must_change_password === 1) {
        document.getElementById("login-page")?.classList.add("hidden");
        document.getElementById("main-app")?.classList.add("hidden");
        openFirstLoginPasswordModal();
        return;
    }
    document.getElementById("login-page")?.classList.add("hidden");
    document.getElementById("main-app")?.classList.remove("hidden");
    createSidebar(currentUser.role);
    switchRole(currentUser.role);
    populateProfile();
    await loadDashboard();
    if (currentUser.role === "student") await loadDiagnosticProfileData();
    initCharts();
    await checkDiagnosticQuiz();
    if (window.location.pathname === "/ai-assistant") await openAIAssistant(true);
}

async function handleGoogleAuthCredential(response) {
    const credential = String(response?.credential || "");
    if (!credential) return;
    activationGoogleCredential = credential;
    if (googleAuthMode === "activation") {
        await activateStudentAccount(credential);
        activationGoogleCredential = "";
        return;
    }
    if (googleAuthMode === "link") {
        const status = document.getElementById("auth-settings-message");
        if (status) status.textContent = "Linking your Google account…";
        try {
            const result = await fetch("/auth/google/link", {
                method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ credential })
            });
            const data = await result.json();
            if (!result.ok || !data.success) throw new Error(data.message || "Could not link Google.");
            currentUser.google_linked = true;
            localStorage.setItem("user", JSON.stringify(currentUser));
            if (status) status.textContent = data.message;
            syncStudentAuthSettings();
            placeGoogleButton("google-auth-home-slot", "login");
        } catch (error) {
            if (status) status.textContent = error.message;
        } finally {
            activationGoogleCredential = "";
        }
        return;
    }
    const errorBox = document.getElementById("login-error");
    if (errorBox) errorBox.textContent = "Checking your linked Google account…";
    try {
        const result = await fetch("/auth/google/login", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ credential })
        });
        const data = await result.json();
        if (!result.ok || !data.success) throw new Error(data.message || "Google sign-in failed.");
        await completeExternalLogin(data);
    } catch (error) {
        if (errorBox) errorBox.textContent = error.message || "Google sign-in could not be verified.";
    } finally {
        activationGoogleCredential = "";
    }
}

function syncStudentAuthSettings() {
    const panel = document.getElementById("student-auth-settings");
    if (!panel) return;
    const isStudent = currentRole === "student" && Boolean(currentUser.id);
    panel.classList.toggle("hidden", !isStudent);
    if (!isStudent) return;
    const email = document.getElementById("auth-settings-email");
    const google = document.getElementById("auth-settings-google-status");
    const input = document.getElementById("verified-email-input");
    if (email) email.textContent = currentUser.email
        ? `${currentUser.email}${currentUser.email_verified ? " (verified)" : " (not verified)"}`
        : "No verified email";
    if (google) google.textContent = currentUser.google_linked
        ? "Google account linked. Use Google recovery if you do not use an AICEE password."
        : "Google account not linked";
    if (input && !input.value) input.value = currentUser.email || "";
    if (currentUser.google_linked) {
        const slot = document.getElementById("settings-google-slot");
        if (slot) slot.innerHTML = '<span class="text-xs text-emerald-700 font-semibold"><i class="fa-solid fa-circle-check mr-1"></i>Google account connected</span>';
    }
}

async function requestVerifiedEmail(event) {
    event.preventDefault();
    const input = document.getElementById("verified-email-input");
    const status = document.getElementById("auth-settings-message");
    const email = String(input?.value || "").trim();
    if (!email) {
        if (status) status.textContent = "Enter the email address you can access.";
        return;
    }
    if (status) status.textContent = "Sending a verification link…";
    try {
        const response = await fetch("/auth/email/verification/request", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email })
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || "Could not send the verification link.");
        if (status) status.textContent = data.message;
    } catch (error) {
        if (status) status.textContent = error.message === "Could not send the verification email."
            ? "The email service could not send this message. Ask the AICEE administrator to check the email service setup."
            : error.message;
    }
}

function openPasswordResetFromLink(token) {
    const tokenInput = document.getElementById("password-reset-token");
    if (tokenInput) tokenInput.value = token;
    document.getElementById("password-reset-modal")?.classList.remove("hidden");
    document.getElementById("password-reset-new")?.focus();
}

async function submitPasswordReset(event) {
    event.preventDefault();
    const token = document.getElementById("password-reset-token")?.value || "";
    const password = document.getElementById("password-reset-new")?.value || "";
    const confirm = document.getElementById("password-reset-confirm")?.value || "";
    const status = document.getElementById("password-reset-status");
    const button = document.getElementById("password-reset-submit");
    if (password !== confirm) {
        if (status) status.textContent = "The passwords do not match.";
        return;
    }
    if (status) status.textContent = "Updating password…";
    if (button) button.disabled = true;
    try {
        const response = await fetch("/reset-password", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, new_password: password })
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || "Could not reset the password.");
        document.getElementById("password-reset-modal")?.classList.add("hidden");
        showMessagePopup("Password updated", "Your password is ready. Sign in with your Student Number and new password.", "success");
    } catch (error) {
        if (status) status.textContent = error.message;
    } finally {
        if (button) button.disabled = false;
    }
}

async function handleOnboardingLink() {
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    const activation = fragment.get("student-activation");
    if (activation) {
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
        const studentNumber = fragment.get("student") || "";
        if (/^[A-Za-z0-9_-]{43}$/.test(activation) && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(studentNumber)) {
            openStudentActivationModal({ token: activation, studentNumber });
        }
        return;
    }
    const params = new URLSearchParams(window.location.search);
    const resetToken = params.get("password-reset");
    const verifyToken = params.get("verify-email");
    if (!resetToken && !verifyToken) return;
    window.history.replaceState(null, "", window.location.pathname);
    if (resetToken) {
        openPasswordResetFromLink(resetToken);
        return;
    }
    const status = document.getElementById("login-error");
    if (status) status.textContent = "Verifying your email link…";
    try {
        const response = await fetch("/auth/email/verification/confirm", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: verifyToken })
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || "This email link is invalid or expired.");
        if (status) status.textContent = data.message;
        const savedUser = JSON.parse(localStorage.getItem("user") || "null");
        if (savedUser?.id) {
            savedUser.email = data.email || savedUser.email || "";
            savedUser.email_verified = true;
            localStorage.setItem("user", JSON.stringify(savedUser));
            if (currentUser.id) currentUser = { ...currentUser, ...savedUser };
            syncStudentAuthSettings();
        }
    } catch (error) {
        if (status) status.textContent = error.message;
    }
}

async function logout() {

    const confirmed =
        await showConfirmPopup({
            title:
                "Log Out of AICEE?",

            message:
                "Are you sure you want to end your current session?",

            confirmText:
                "Log Out",

            cancelText:
                "Cancel",

            type:
                "danger"
        });

    if (!confirmed) {
        return;
    }

    try {
        await fetch(
            `${AICEE_API_ORIGIN}/logout`,
            { method: "POST" }
        );
    } catch (error) {
        console.warn(
            "Server logout warning:",
            error
        );
    }

    clearAiceeSession();

    currentUser = {
        id: null,
        name: "",
        role: "",
        email: "",
        student_number: "",
        grade_level: "",
        email_verified: false,
        google_linked: false,
        password_login_enabled: true,
        bio: "",
        section_name: "",
        created_at: null,
        diagnostic_completed: 0,
        must_change_password: 0
    };

    currentRole = "student";

    const mainApp =
        document.getElementById(
            "main-app"
        );

    const loginPage =
        document.getElementById(
            "login-page"
        );

    if (mainApp) {
        mainApp.classList.add("hidden");
    }

    if (loginPage) {
        loginPage.classList.remove("hidden");
    }

    window.AIcee3D?.reset?.();

}


async function ensureTeacherLearningData() {
    if (currentRole !== "teacher") return;

    if (!Array.isArray(managedStudents) || managedStudents.length === 0) {
        try {
            const response = await fetch(`/teacher-students/${currentUser.id}`);
            const data = await response.json();
            if (response.ok && data.success) {
                managedStudents = Array.isArray(data.students) ? data.students : [];
            }
        } catch (error) {
            console.warn("Teacher student learning data warning:", error);
        }
    }

    const hasDashboardData =
        latestTeacherDashboardData &&
        (
            Object.keys(latestTeacherDashboardData.stats || {}).length > 0 ||
            (latestTeacherDashboardData.at_risk_students || []).length > 0
        );

    if (!hasDashboardData) {
        await populateTeacherContent();
    }
}

async function renderTeacherAIInsightsPage() {
    if (currentRole !== "teacher") return;

    await ensureTeacherLearningData();

    const total = managedStudents.length || Number(latestTeacherDashboardData.stats?.total_students) || 0;
    const ready = managedStudents.filter(
        student => Number(student.diagnostic_completed) === 1
    ).length;
    const pending = Math.max(0, total - ready);
    const atRisk = Array.isArray(latestTeacherDashboardData.at_risk_students)
        ? latestTeacherDashboardData.at_risk_students
        : [];

    const totalEl = document.getElementById("teacher-insights-total");
    const readyEl = document.getElementById("teacher-insights-ready");
    const pendingEl = document.getElementById("teacher-insights-pending");
    const supportEl = document.getElementById("teacher-insights-support");
    const list = document.getElementById("teacher-insights-student-list");

    if (totalEl) totalEl.textContent = total;
    if (readyEl) readyEl.textContent = ready;
    if (pendingEl) pendingEl.textContent = pending;
    if (supportEl) supportEl.textContent = atRisk.length;

    if (list) {
        if (atRisk.length === 0) {
            list.innerHTML = `
                <div class="rounded-2xl bg-emerald-50 border border-emerald-100 p-5 text-sm text-emerald-700">
                    <div class="font-semibold"><i class="fa-solid fa-circle-check mr-2"></i>No urgent learning signals right now</div>
                    <p class="mt-2 text-emerald-700/80">Students who fall below the current support threshold will appear here as learning-priority signals for the prototype.</p>
                </div>
            `;
        } else {
            list.innerHTML = atRisk.map(student => {
                const name = escapeHTML(student.student_name || "Student");
                const grade = Number(student.average_grade) || 0;
                return `
                    <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border border-gray-100 rounded-2xl p-4">
                        <div>
                            <div class="font-semibold text-gray-900">${name}</div>
                            <div class="text-xs text-gray-500 mt-1">AIcee may prioritize clearer explanations, guided review, and follow-up checks for this learner.</div>
                        </div>
                        <span class="inline-flex self-start sm:self-auto px-3 py-1.5 rounded-full bg-amber-100 text-amber-700 text-xs font-bold">${grade}% signal</span>
                    </div>
                `;
            }).join("");
        }
    }
}

function renderTeacherContextDataPage() {
    if(currentRole!=="teacher") return;
    const portalList=document.getElementById("teacher-context-portal-list");
    const moodleList=document.getElementById("teacher-context-moodle-list");
    if(portalList) portalList.innerHTML='<div class="text-sm text-gray-500">Grade/Portal context is not used by the current AIcee personalization flow.</div>';
    if(moodleList) moodleList.innerHTML='<div class="text-sm text-gray-500">Teacher-uploaded PDF learning materials are used only when a student selects a material inside AIcee.</div>';
}

function openTeacherStudentInsight(studentId) {
    const student = managedStudents.find(
        item => Number(item.id) === Number(studentId)
    );

    if (!student) {
        showMessagePopup("Student not found", "Refresh the Student Learning Profiles page and try again.", "error");
        return;
    }

    const diagnosticReady = Number(student.diagnostic_completed) === 1;
    const readiness = diagnosticReady
        ? "AI learning profile is ready for personalization."
        : "Diagnostic assessment is still pending, so personalization is limited.";

    showMessagePopup(
        "AI Learning Profile",
        `${student.name}\nSection: ${student.section_name || "No section"}\nDiagnostic: ${diagnosticReady ? "Completed" : "Pending"}\n\n${readiness}\n\nAIcee uses recurring diagnostic results as the main learning signal. Teacher-uploaded PDF materials can also be selected by students inside AIcee for lesson-based guidance.`,
        diagnosticReady ? "success" : "warning"
    );
}

async function navigateTo(page) {

    closeMobileSidebar();

    const studentHiddenLmsPages = new Set([
        "modules",
        "assignments",
        "submissions",
        "gradebook",
        "grades"
    ]);

    const teacherHiddenLmsPages = new Set([
        "modules",
        "assignments",
        "submissions",
        "gradebook",
        "grades"
    ]);

    if (
        (currentRole === "student" && studentHiddenLmsPages.has(page)) ||
        (currentRole === "teacher" && teacherHiddenLmsPages.has(page))
    ) {
        page = "dashboard";
    }

    const titleEl =
        document.getElementById(
            "current-page-title"
        );

    if (titleEl) {
        const pageTitles = {
            dashboard: "Dashboard",
            students: currentRole === "teacher" ? "Student Learning Profiles" : "Students",
            "teacher-ai-insights": "AI Learning Insights",
            "teacher-context": "AI Context Data",
            "admin-accounts": "Account Management",
            "admin-roster": "Student Roster",
            "admin-sections": "Sections",
            "admin-data-sources": "Data Sources",
            "admin-content-safety": "Content Safety",
            arena: "AIcee Arena",
            "admin-arena": "Arena Management",
            profile: currentRole === "student" ? "My Learning Profile" : (currentRole === "admin" ? "My Admin Profile" : "Profile"),
            settings: "Settings"
        };

        titleEl.textContent = pageTitles[page] ||
            (page.charAt(0).toUpperCase() + page.slice(1));
    }

    setActiveSidebarPage(page);
    hideAllDashboards();

    if (page === "arena") {
        if (currentRole !== "student") return;
        const view = document.getElementById("arena-view");
        if (view) {
            view.classList.remove("hidden");
            animatePage(view);
        }
        await loadArenaHome();
        return;
    }

    if (page === "admin-arena") {
        if (currentRole !== "admin") return;
        const view = document.getElementById("arena-admin-view");
        if (view) {
            view.classList.remove("hidden");
            animatePage(view);
        }
        await loadArenaAdmin();
        return;
    }

    if (page === "admin-content-safety") {
        if (currentRole !== "admin") return;
        const view = document.getElementById("admin-content-safety-view");
        if (view) {
            view.classList.remove("hidden");
            animatePage(view);
        }
        await loadContentSafetyAdmin();
        return;
    }

    if (page === "admin-accounts") {
        if (currentRole !== "admin") return;
        const view = document.getElementById("admin-accounts-view");
        if (view) {
            view.classList.remove("hidden");
            animatePage(view);
        }
        await Promise.all([loadAdminAccounts(), loadAdminSections()]);
        return;
    }

    if (page === "admin-roster") {
        if (currentRole !== "admin") return;
        const view = document.getElementById("admin-roster-view");
        if (view) {
            view.classList.remove("hidden");
            animatePage(view);
        }
        placeGoogleButton("google-auth-home-slot", "login");
        await loadStudentRoster("pending");
        return;
    }

    if (page === "admin-sections") {
        if (currentRole !== "admin") return;
        const view = document.getElementById("admin-sections-view");
        if (view) {
            view.classList.remove("hidden");
            animatePage(view);
        }
        await Promise.all([loadAdminAccounts(), loadAdminSections()]);
        renderAdminSections();
        await loadAdminModuleSubjects();
        return;
    }

    if (page === "admin-data-sources") {
        if (currentRole !== "admin") return;
        const view = document.getElementById("admin-data-sources-view");
        if (view) {
            view.classList.remove("hidden");
            animatePage(view);
        }
        return;
    }

    if (page === "teacher-ai-insights") {
        if (currentRole !== "teacher") return;

        const view = document.getElementById("teacher-ai-insights-view");
        if (view) {
            view.classList.remove("hidden");
            animatePage(view);
        }

        await renderTeacherAIInsightsPage();
        return;
    }

    if (page === "teacher-context") {
        if (currentRole !== "teacher") return;

        const view = document.getElementById("teacher-context-view");
        if (view) {
            view.classList.remove("hidden");
            animatePage(view);
        }

        renderTeacherContextDataPage();
        return;
    }

    if (page === "students") {

        const studentsView =
            document.getElementById(
                "students-view"
            );

        if (studentsView) {
            studentsView.classList.remove(
                "hidden"
            );

            animatePage(
                studentsView
            );
        }

        await loadManagedStudents();
        return;
    }

    if (page === "modules") {

        const modulesView =
            document.getElementById(
                "modules-view"
            );

        if (modulesView) {
            modulesView.classList.remove(
                "hidden"
            );

            animatePage(
                modulesView
            );
        }

        populateModules();
        return;
    }

    if (page === "assignments") {

        const assignmentsView =
            document.getElementById(
                "assignments-view"
            );

        if (assignmentsView) {
            assignmentsView.classList.remove(
                "hidden"
            );

            animatePage(
                assignmentsView
            );
        }

        await loadAssignments();
        return;
    }

    if (page === "submissions") {

    const submissionsView =
        document.getElementById(
            "submissions-view"
        );

    if (submissionsView) {

        submissionsView.classList.remove(
            "hidden"
        );

        animatePage(
            submissionsView
        );

    }

    await loadTeacherSubmissions();

    return;
}

    if (page === "gradebook") {

        if (currentRole !== "teacher") {
            return;
        }

        const gradebookView =
            document.getElementById(
                "gradebook-view"
            );

        if (gradebookView) {
            gradebookView.classList.remove(
                "hidden"
            );

            animatePage(
                gradebookView
            );
        }

        await loadGradebookSections();
        return;
    }

    if (page === "grades") {

        const gradesView =
            document.getElementById(
                "grades-view"
            );

        if (gradesView) {
            gradesView.classList.remove(
                "hidden"
            );

            animatePage(
                gradesView
            );
        }

        if (currentRole === "student") {
            await loadStudentOfficialGrades();
        } else {
            populateFullGrades();
        }

        return;
    }

    if (page === "settings") {
        const settingsView = document.getElementById("settings-view");

        if (settingsView) {
            settingsView.classList.remove("hidden");
            animatePage(settingsView);
        }

        syncSettingsControls();
        syncStudentAuthSettings();
        if (currentRole === "student" && !currentUser.google_linked) {
            placeGoogleButton("settings-google-slot", "link");
        } else {
            placeGoogleButton("google-auth-home-slot", "login");
        }
        setActiveSidebarPage("settings");
        return;
    }

    if (page === "profile") {

        const profileView =
            document.getElementById(
                "profile-view"
            );

        if (profileView) {
            profileView.classList.remove(
                "hidden"
            );

            animatePage(
                profileView
            );
        }

        await loadProfile();
        return;
    }

    if (currentRole === "student") {

        const studentDashboard =
            document.getElementById(
                "student-dashboard"
            );

        if (studentDashboard) {
            studentDashboard.classList.remove(
                "hidden"
            );

            animatePage(
                studentDashboard
            );
        }

        await loadArenaHome();

    } else if (currentRole === "teacher") {

        const teacherDashboard =
            document.getElementById(
                "teacher-dashboard"
            );

        if (teacherDashboard) {
            teacherDashboard.classList.remove(
                "hidden"
            );

            animatePage(
                teacherDashboard
            );
        }

        // Refresh analytics whenever the teacher returns to Dashboard.
        await populateTeacherContent();

    } else {

        const adminDashboard =
            document.getElementById(
                "admin-dashboard"
            );

        if (adminDashboard) {
            adminDashboard.classList.remove(
                "hidden"
            );

            animatePage(
                adminDashboard
            );
        }

        await loadAdminOverview();
    }
}


async function loadAIceeLearningMaterials(){
    if(currentRole!=="student"||!currentUser.id) return;
    const select=document.getElementById("ai-module-select"); if(!select) return;
    select.innerHTML='<option value="">No specific learning material</option>';
    try{
        const r=await fetch(`/ai-learning-materials/${currentUser.id}`); const d=await r.json();
        if(!r.ok||!d.success) throw new Error(d.message||"Failed to load learning materials.");
        aiLearningMaterials=Array.isArray(d.modules)?d.modules:[];
        aiLearningMaterials.forEach(m=>{const o=document.createElement("option");o.value=m.id;o.textContent=m.ai_readable?`${m.title} — ${m.subject_name || "Subject unassigned"} — ${m.teacher_name}`:`${m.title} — ${m.subject_name || "Subject unassigned"} — PDF required for AI reading`;o.disabled=!m.ai_readable;select.appendChild(o);});
    }catch(e){console.error("Learning materials load error:",e);}
}

function appendAIChatMessage(role, text, options = {}) {
    const chat = document.getElementById("ai-chat-log");
    if (!chat) return null;

    const messageText = String(text || "").trim();
    if (!messageText) return null;

    if (role === "user") {
        const wrapper = document.createElement("div");
        wrapper.className = "flex justify-end mb-6 aicee-chat-row aicee-chat-row-user";

        const bubble = document.createElement("div");
        bubble.className =
            "aicee-chat-bubble aicee-user-bubble px-5 py-3 rounded-3xl max-w-[70%] whitespace-pre-wrap break-words";
        bubble.textContent = messageText;

        if (options.moduleTitle) {
            const material = document.createElement("div");
            material.className = "aicee-material-tag text-[11px] opacity-80 mt-2";
            material.textContent = `Material: ${options.moduleTitle}`;
            bubble.appendChild(material);
        }

        wrapper.appendChild(bubble);
        chat.appendChild(wrapper);

        requestAnimationFrame(() => {
            wrapper.classList.add("aicee-chat-row-visible");
        });

        return wrapper;
    }

    const wrapper = document.createElement("div");
    wrapper.className = "flex justify-start mb-4 aicee-chat-row aicee-chat-row-model";

    const bubble = document.createElement("div");
    bubble.className = options.warning
        ? "aicee-chat-bubble aicee-warning-bubble p-4 rounded-3xl max-w-[80%] whitespace-pre-wrap break-words"
        : options.fallback
            ? "aicee-chat-bubble aicee-error-bubble p-4 rounded-3xl max-w-[80%] whitespace-pre-wrap break-words"
            : "aicee-chat-bubble aicee-assistant-bubble p-4 rounded-3xl max-w-[80%] whitespace-pre-wrap break-words";

    bubble.textContent = messageText;
    wrapper.appendChild(bubble);
    chat.appendChild(wrapper);

    requestAnimationFrame(() => {
        wrapper.classList.add("aicee-chat-row-visible");
    });

    return wrapper;
}

function showAIceeThinkingIndicator(selectedMaterial = null) {
    const chat = document.getElementById("ai-chat-log");
    if (!chat) return null;

    document
        .getElementById("aicee-thinking-indicator")
        ?.remove();

    const wrapper = document.createElement("div");
    wrapper.id = "aicee-thinking-indicator";
    wrapper.className =
        "flex justify-start mb-4 aicee-chat-row aicee-chat-row-model aicee-chat-row-visible";

    const bubble = document.createElement("div");
    bubble.className =
        "aicee-chat-bubble aicee-assistant-bubble aicee-thinking-bubble p-4 rounded-3xl max-w-[88%]";

    const row = document.createElement("div");
    row.className = "flex items-start gap-3";

    const orb = document.createElement("div");
    orb.className = "aicee-thinking-orb";
    orb.innerHTML = `
        <span></span>
        <span></span>
        <span></span>
    `;

    const copy = document.createElement("div");
    copy.className = "min-w-0";

    const title = document.createElement("div");
    title.className = "aicee-thinking-title font-semibold text-sm";

    const subtitle = document.createElement("div");
    subtitle.className =
        "aicee-thinking-subtitle text-xs opacity-70 mt-1 leading-relaxed";

    function setStatus(nextTitle, nextSubtitle) {
        title.textContent = nextTitle;
        subtitle.textContent = nextSubtitle;
        chat.scrollTop = chat.scrollHeight;
    }

    if (selectedMaterial) {
        setStatus(
            "AIcee is reading your learning material...",
            `Preparing a guided response using "${selectedMaterial.title}".`
        );
    } else {
        setStatus(
            "AIcee is reviewing your learning context...",
            "Please wait while I prepare a guided response."
        );
    }

    copy.appendChild(title);
    copy.appendChild(subtitle);

    row.appendChild(orb);
    row.appendChild(copy);

    bubble.appendChild(row);
    wrapper.appendChild(bubble);
    chat.appendChild(wrapper);

    chat.scrollTop = chat.scrollHeight;

    const timers = [
        setTimeout(() => {
            if (!wrapper.isConnected) return;

            if (selectedMaterial) {
                setStatus(
                    "AIcee is analyzing the material...",
                    "Connecting the lesson with your learning profile."
                );
            } else {
                setStatus(
                    "AIcee is thinking through your question...",
                    "Using your recent learning context to guide the response."
                );
            }
        }, 3500),

        setTimeout(() => {
            if (!wrapper.isConnected) return;

            setStatus(
                "AIcee is preparing your personalized guidance...",
                selectedMaterial
                    ? "Almost ready — organizing the material into a clearer explanation."
                    : "Almost ready — organizing the response into helpful steps."
            );
        }, 7500),

        setTimeout(() => {
            if (!wrapper.isConnected) return;

            setStatus(
                "Still working on it...",
                selectedMaterial
                    ? "Large learning materials may take a little longer to process."
                    : "The AI service is taking a little longer than usual."
            );
        }, 14000)
    ];

    return {
        element: wrapper,
        remove() {
            timers.forEach(timer => clearTimeout(timer));
            wrapper.classList.add("aicee-thinking-out");

            setTimeout(() => {
                wrapper.remove();
            }, 180);
        }
    };
}

function setAIceeComposerBusy(isBusy) {
    const input = document.getElementById("ai-input");
    const select = document.getElementById("ai-module-select");
    const attachButton = document.getElementById("ai-attach-button");
    const voiceButton = document.getElementById("ai-voice-button");
    const sendButton =
        document.getElementById("ai-send-button") ||
        document.querySelector('#ai-modal button[onclick*="sendAIMessage"]');

    if (input) input.disabled = Boolean(isBusy);
    if (select) select.disabled = Boolean(isBusy);
    if (attachButton) attachButton.disabled = Boolean(isBusy);
    if (voiceButton) voiceButton.disabled = Boolean(isBusy);
    if (sendButton) {
        sendButton.disabled = Boolean(isBusy);
        sendButton.classList.toggle("aicee-send-busy", Boolean(isBusy));
    }
}

// 1. LOAD AI CHAT HISTORY (Naka-default na sa currentConversationId)
async function loadAIChatHistory(conversationId) {
    const targetId = conversationId || currentConversationId;
    if (!currentUser.id || !targetId) {
        return [];
    }

    try {
        const response = await fetch(
            `/ai/conversations/${targetId}/messages`
        );
        const data = await response.json();

        if (!response.ok || !data.success) {
            throw new Error(
                data.message || "Failed to load AIcee chat history."
            );
        }

        const messages = Array.isArray(data.messages)
            ? data.messages
            : [];

        messages.forEach(item => {
            appendAIChatMessage(
                item.role === "user" ? "user" : "model",
                item.content,
                {
                    moduleTitle: item.module_title || null,
                    fallback: Boolean(item.is_fallback)
                }
            );
        });

        return messages;
    } catch (error) {
        console.error(
            "AIcee chat history load error:",
            error
        );
        return [];
    }
}

// ==========================================
// AICEE CHAT & SIDEBAR HISTORY LOGIC
// ==========================================

function syncAIChatSidebarControls() {
    const workspace = document.querySelector(".aicee-assistant-workspace");
    if (!workspace) return;

    const mobile = window.matchMedia("(max-width: 767px)").matches;
    const isOpen = mobile
        ? workspace.classList.contains("aicee-sidebar-open")
        : !workspace.classList.contains("aicee-sidebar-collapsed");
    const toggle = document.getElementById("ai-sidebar-toggle");
    const scrim = document.getElementById("ai-sidebar-scrim");
    const label = isOpen ? "Hide recent chats" : "Show recent chats";

    if (toggle) {
        toggle.setAttribute("aria-expanded", String(isOpen));
        toggle.setAttribute("aria-label", label);
        toggle.title = label;
    }
    if (scrim) scrim.classList.toggle("hidden", !mobile || !isOpen);
}

function setAIChatSidebarOpen(isOpen) {
    const workspace = document.querySelector(".aicee-assistant-workspace");
    if (!workspace) return;

    const mobile = window.matchMedia("(max-width: 767px)").matches;
    if (mobile) {
        workspace.classList.toggle("aicee-sidebar-open", Boolean(isOpen));
    } else {
        workspace.classList.toggle("aicee-sidebar-collapsed", !isOpen);
        workspace.classList.remove("aicee-sidebar-open");
    }
    syncAIChatSidebarControls();
}

function toggleAIChatSidebar(forceOpen) {
    const workspace = document.querySelector(".aicee-assistant-workspace");
    if (!workspace) return;
    const mobile = window.matchMedia("(max-width: 767px)").matches;
    const isOpen = mobile
        ? workspace.classList.contains("aicee-sidebar-open")
        : !workspace.classList.contains("aicee-sidebar-collapsed");
    setAIChatSidebarOpen(typeof forceOpen === "boolean" ? forceOpen : !isOpen);
}

window.addEventListener("resize", syncAIChatSidebarControls);


// 1. Kumuha at mag-display ng listahan ng past chats sa sidebar
async function loadConversationsList() {
    if (!currentUser.id) return;
    const listContainer = document.getElementById("ai-conversations-list");
    if (!listContainer) return;

    try {
        const response = await fetch("/ai/conversations"); // Walang manual authToken dahil auto-injected na
        const data = await response.json();

        if (!response.ok || !data.success) throw new Error(data.message);

        const conversations = Array.isArray(data.conversations) ? data.conversations : [];
        if (conversations.length === 0) {
            listContainer.innerHTML = `<div class="text-xs text-gray-500 p-3 text-center">No past chats yet.</div>`;
            return;
        }

        listContainer.innerHTML = conversations.map(chat => {
            const isActive = Number(currentConversationId) === Number(chat.id);
            const activeClass = isActive 
                ? "bg-blue-600/20 text-blue-400 font-semibold border border-blue-500/30" 
                : "text-gray-300 hover:bg-gray-800/80";

            return `
                <button type="button" onclick="selectConversation(${chat.id})" class="w-full text-left px-3 py-2.5 rounded-xl text-xs transition-all truncate flex items-center justify-between mb-1 ${activeClass}">
                    <span class="truncate mr-2"><i class="fa-regular fa-message mr-2 opacity-70"></i>${escapeHTML(chat.title || 'Study Session')}</span>
                </button>
            `;
        }).join("");
    } catch (error) {
        console.error("Sidebar history error:", error);
        listContainer.innerHTML = `<div class="text-xs text-red-500 p-3 text-center">Failed to load history</div>`;
    }
}

// 2. Mag-switch sa napiling lumang chat mula sa sidebar
async function selectConversation(conversationId) {
    if (!conversationId) return;
    currentConversationId = conversationId;
    const chatLog = document.getElementById("ai-chat-log");
    if (chatLog) chatLog.innerHTML = "";
    await loadAIChatHistory(conversationId);
    await loadConversationsList();
    if (window.matchMedia("(max-width: 767px)").matches) setAIChatSidebarOpen(false);
}

// 3. Mag-start ng bagong chat session ("+ New chat" button)
async function startNewChat() {
    // 1. I-reset ang ID para malaman ng system na bagong session ito
    currentConversationId = null;

    const chatLog = document.getElementById("ai-chat-log");
    if (chatLog) {
        // 2. Linisin ang chat history window
        chatLog.innerHTML = "";

        // 3. Maglagay ng bagong AIcee greeting
        const greeting = document.createElement("div");
        greeting.className = "aicee-chat-bubble aicee-assistant-bubble aicee-greeting-bubble p-4 rounded-2xl max-w-[80%] whitespace-pre-wrap break-words mb-4";
        
        const firstName = String(currentUser.name || "Student").trim().split(/\s+/)[0] || "Student";
        greeting.textContent = currentRole === "teacher"
            ? `Hello ${firstName}! I can help plan lessons, explain concepts, and review teaching materials.`
            : currentRole === "admin"
                ? `Hello ${firstName}! I can help with AICEE system and education technology questions.`
                : `Hello ${firstName}! I'm ready to help you study. Select a lesson or ask me a question.`;
        
        chatLog.appendChild(greeting);
    }

    // 4. I-refresh ang sidebar para mawala ang highlight (blue background) sa mga lumang chat
    await loadConversationsList();
    if (window.matchMedia("(max-width: 767px)").matches) setAIChatSidebarOpen(false);
}
// 4. I-load ang mga mensahe sa loob ng chat
async function loadAIChatHistory(conversationId) {
    const targetId = conversationId || currentConversationId;
    if (!currentUser.id || !targetId) return [];

    try {
        const response = await fetch(`/ai/conversations/${targetId}/messages`);
        const data = await response.json();

        if (!response.ok || !data.success) throw new Error(data.message);

        const messages = Array.isArray(data.messages) ? data.messages : [];
        messages.forEach(item => {
            appendAIChatMessage(item.role === "user" ? "user" : "model", item.content, {
                moduleTitle: item.module_title || null,
                fallback: Boolean(item.is_fallback)
            });
        });
        return messages;
    } catch (error) {
        console.error("AIcee chat history load error:", error);
        return [];
    }
}

// 5. Burahin ang current chat
async function clearAIChatHistory() {
    if (!currentUser.id || !currentConversationId) {
        showLegacyAlert("Walang active chat na pwedeng i-clear.");
        return;
    }

    const confirmed = await showConfirmPopup({
        title: "Clear AIcee chat history?",
        message: "Burahin ang current chat session na ito?",
        confirmText: "Clear history",
        cancelText: "Cancel",
        type: "warning"
    });

    if (!confirmed) return;

    try {
        const response = await fetch(`/ai/conversations/${currentConversationId}`, { method: "DELETE" });
        const data = await response.json();

        if (!response.ok || !data.success) throw new Error(data.message);

        currentConversationId = null;
        await openAIAssistant();
        await loadConversationsList();
    } catch (error) {
        console.error("Clear chat error:", error);
        showLegacyAlert("Could not clear AIcee chat history.");
    }
}

// 6. Buksan ang Modal (at i-load ang chat + sidebar)
async function openAIAssistant(eventOrFromRoute = false) {
    const modal = document.getElementById("ai-modal");
    if (!modal || !currentUser.id) return;

    const fromRoute = eventOrFromRoute === true;
    if (eventOrFromRoute && typeof eventOrFromRoute.preventDefault === "function") {
        eventOrFromRoute.preventDefault();
    }

    if (!fromRoute && window.location.pathname !== "/ai-assistant") {
        window.history.pushState({ aiceeAssistant: true }, "", "/ai-assistant");
    }

    modal.classList.remove("hidden", "aicee-ai-modal-closing");
    void modal.offsetWidth;
    modal.classList.add("aicee-ai-modal-open");
    if (window.matchMedia("(max-width: 767px)").matches) setAIChatSidebarOpen(false);

    const materialSelect = document.getElementById("ai-module-select");
    if (materialSelect) materialSelect.classList.toggle("hidden", currentRole !== "student");
    document.getElementById("ai-solo-practice").hidden = currentRole !== "student";
    document.getElementById("ai-practice-history").hidden = currentRole !== "student";
    document.getElementById("ai-open-tutor-tools").hidden = currentRole !== "student";
    const voiceInput = document.getElementById("ai-voice-button");
    if (voiceInput) voiceInput.classList.toggle("hidden", currentRole !== "student");
    const title = document.getElementById("ai-assistant-title");
    const subtitle = document.getElementById("ai-assistant-subtitle");
    if (title) title.textContent = currentRole === "teacher" ? "AIcee Teacher Assistant" : currentRole === "admin" ? "AIcee Assistant" : "AIcee Study Assistant";
    if (subtitle) subtitle.textContent = currentRole === "teacher"
        ? "Lesson ideas, explanations, and teaching materials"
        : currentRole === "admin"
            ? "AICEE system and education technology help"
            : "Personalized learning companion";

    if (currentRole === "student") await loadAIceeLearningMaterials();
    
    const chat = document.getElementById("ai-chat-log");
    if (!chat) return;
    chat.innerHTML = "";

    const greeting = document.createElement("div");
    greeting.className = "aicee-chat-bubble aicee-assistant-bubble aicee-greeting-bubble p-4 rounded-2xl max-w-[80%] whitespace-pre-wrap break-words mb-4";
    const firstName = String(currentUser.name || "Student").trim().split(/\s+/)[0] || "Student";
    greeting.textContent = currentRole === "teacher"
        ? `Hello ${firstName}! I can help plan lessons, explain concepts, and review teaching materials.`
        : currentRole === "admin"
            ? `Hello ${firstName}! I can help with AICEE system and education technology questions.`
            : `Hello ${firstName}! I'm ready to help you study. Select a lesson or ask me a question.`;
    chat.appendChild(greeting);

    // Default chat fallback
    if (!currentConversationId) {
        try {
            const res = await fetch("/ai/conversations");
            const data = await res.json();
            if (res.ok && data.success && Array.isArray(data.conversations) && data.conversations.length > 0) {
                currentConversationId = data.conversations[0].id;
            }
        } catch (e) {
            console.warn("Could not fetch active conversation:", e);
        }
    }

    if (currentConversationId) {
        await loadAIChatHistory(currentConversationId);
    }
    
    chat.scrollTop = chat.scrollHeight;
    await loadConversationsList(); // I-refresh ang sidebar
    
    setTimeout(() => document.getElementById("ai-input")?.focus(), 180);
}

// 7. Isara ang Modal (Fix for the 'X' button)
function closeAIModal() {
    const modal = document.getElementById("ai-modal");
    if (!modal) return;
    if (window.location.pathname === "/ai-assistant") {
        if (window.history.state?.aiceeAssistant) {
            window.history.back();
        } else {
            window.history.replaceState({}, "", "/");
        }
    }
    modal.classList.remove("aicee-ai-modal-open");
    modal.classList.add("aicee-ai-modal-closing");
    setTimeout(() => {
        modal.classList.add("hidden");
        modal.classList.remove("aicee-ai-modal-closing");
        document.getElementById("aicee-thinking-indicator")?.remove();
        setAIceeComposerBusy(false);
    }, 180);
}

window.addEventListener("popstate", () => {
    if (window.location.pathname === "/ai-assistant") {
        openAIAssistant(true);
    } else {
        const modal = document.getElementById("ai-modal");
        if (modal && !modal.classList.contains("hidden")) {
            modal.classList.add("hidden");
            modal.classList.remove("aicee-ai-modal-open", "aicee-ai-modal-closing");
        }
    }
});

function handleAIAttachmentSelection(input) {
    const status = document.getElementById("ai-voice-status");
    const selected = Array.from(input?.files || []);
    const remaining = Math.max(0, 4 - aiPendingAttachments.length);
    for (const file of selected.slice(0, remaining)) {
        if (file.size > 10 * 1024 * 1024) {
            if (status) status.textContent = `${file.name} is over the 10 MB per-file limit.`;
            continue;
        }
        if (aiPendingAttachments.some(item => item.file.name === file.name && item.file.size === file.size)) continue;
        const isImage = /^image\/(png|jpeg|webp)$/i.test(file.type);
        aiPendingAttachments.push({ file, previewUrl: isImage ? URL.createObjectURL(file) : "" });
    }
    if (selected.length > remaining && status) status.textContent = "You can attach up to 4 files to one message.";
    if (input) input.value = "";
    renderAIAttachmentPreview();
}

function renderAIAttachmentPreview() {
    const container = document.getElementById("ai-attachment-preview");
    if (!container) return;
    container.replaceChildren();
    container.classList.toggle("hidden", aiPendingAttachments.length === 0);
    aiPendingAttachments.forEach((item, index) => {
        const card = document.createElement("div");
        card.className = "flex items-center gap-2 bg-gray-800 border border-gray-700 rounded-xl px-2 py-1.5 max-w-full";
        if (item.previewUrl) {
            const preview = document.createElement("img"); preview.src = item.previewUrl; preview.alt = ""; preview.className = "w-9 h-9 object-cover rounded-lg"; card.append(preview);
        } else {
            const icon = document.createElement("i"); icon.className = "fa-solid fa-file-lines text-blue-300 px-1"; card.append(icon);
        }
        const label = document.createElement("span"); label.className = "text-xs text-slate-200 truncate max-w-[180px]"; label.textContent = `${item.file.name} · ${(item.file.size / 1024 / 1024).toFixed(1)} MB`; card.append(label);
        if (item.previewUrl && currentRole === "student") {
            const save = document.createElement("button");
            save.type = "button";
            save.className = "text-xs text-slate-200";
            save.textContent = "Save image";
            save.onclick = async () => {
                save.disabled = true;
                try {
                    await window.saveLearningImage(item.file, item.file.name);
                    save.textContent = "Saved";
                } catch (error) {
                    showMessagePopup("Could not save image", error.message, "error");
                    save.disabled = false;
                }
            };
            card.append(save);
        }
        const remove = document.createElement("button"); remove.type = "button"; remove.className = "text-slate-400 hover:text-rose-300 px-1"; remove.setAttribute("aria-label", `Remove ${item.file.name}`); remove.innerHTML = "<i class=\"fa-solid fa-xmark\"></i>"; remove.addEventListener("click", () => removeAIAttachment(index)); card.append(remove);
        container.append(card);
    });
}

function removeAIAttachment(index) {
    const [removed] = aiPendingAttachments.splice(index, 1);
    if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
    renderAIAttachmentPreview();
}

async function toggleAiceeVoiceInput(targetId, statusId, button) {
    const status = document.getElementById(statusId);
    const target = document.getElementById(targetId);
    if (!target) return;
    if (activeAiceeRecorder?.state === "recording") {
        if (activeAiceeVoiceTarget !== targetId) {
            if (status) status.textContent = "Finish the recording already in progress first.";
            return;
        }
        if (status) status.textContent = "Sending the recording securely for transcription…";
        activeAiceeRecorder.stop();
        return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        if (status) status.textContent = "Voice recording is not supported in this browser. You can type your message instead.";
        return;
    }
    try {
        activeAiceeMicStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find(type => MediaRecorder.isTypeSupported(type));
        activeAiceeRecorder = new MediaRecorder(activeAiceeMicStream, mimeType ? { mimeType } : undefined);
        activeAiceeVoiceTarget = targetId;
        const recorder = activeAiceeRecorder;
        const chunks = [];
        recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
        recorder.onstop = async () => {
            const stream = activeAiceeMicStream;
            stream?.getTracks().forEach(track => track.stop());
            activeAiceeMicStream = null;
            activeAiceeRecorder = null;
            activeAiceeVoiceTarget = null;
            if (button) { button.disabled = true; button.innerHTML = "<i class=\"fa-solid fa-spinner fa-spin\"></i>"; }
            try {
                const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
                const extension = blob.type.includes("mp4") ? ".m4a" : blob.type.includes("ogg") ? ".ogg" : ".webm";
                const form = new FormData();
                form.append("audio", new File([blob], `aicee-voice${extension}`, { type: blob.type }));
                const response = await fetch("/api/ai/transcribe", { method: "POST", body: form });
                const data = await response.json();
                if (!response.ok || !data.success) throw new Error(data.message || "Could not transcribe this recording.");
                const transcript = String(data.text || "").trim();
                if (transcript) {
                    target.value = `${target.value.trim()}${target.value.trim() ? " " : ""}${transcript}`.slice(0, target.maxLength > 0 ? target.maxLength : 4000);
                    target.focus();
                }
                if (status) status.textContent = data.needs_revision ? `${data.warning} Edit or remove the transcript before you send it.` : "Transcript added. Review or edit it before sending. Audio is not stored.";
            } catch (error) {
                if (status) status.textContent = error.message || "Voice transcription failed. Try again or type instead.";
            } finally {
                if (button) { button.disabled = false; button.innerHTML = button.id === "arena-voice-button" ? "<i class=\"fa-solid fa-microphone\"></i> Speak" : "<i class=\"fa-solid fa-microphone\"></i>"; }
            }
        };
        recorder.start();
        if (button) { button.innerHTML = "<i class=\"fa-solid fa-stop\"></i> Stop"; button.setAttribute("aria-label", "Stop recording"); }
        if (status) status.textContent = "Recording… select Stop when finished. Nothing is sent until you stop.";
    } catch (error) {
        activeAiceeMicStream?.getTracks().forEach(track => track.stop());
        activeAiceeMicStream = null;
        if (status) status.textContent = error.name === "NotAllowedError" ? "Microphone permission was denied. Type your message or allow microphone access in your browser." : "Could not start the microphone. Check your device and retry.";
    }
}

function setAiceeVoiceOutput(enabled) {
    localStorage.setItem("aicee_voice_output", enabled ? "true" : "false");
    if (!enabled && window.speechSynthesis) window.speechSynthesis.cancel();
}

function saveAiceeVoicePreference() {
    localStorage.setItem("aicee_voice_uri", document.getElementById("ai-voice-select")?.value || "");
    localStorage.setItem("aicee_voice_rate", document.getElementById("ai-voice-speed")?.value || "1");
}

function initializeAiceeVoiceControls() {
    const output = document.getElementById("ai-voice-output");
    const select = document.getElementById("ai-voice-select");
    const speed = document.getElementById("ai-voice-speed");
    if (output) output.checked = localStorage.getItem("aicee_voice_output") === "true";
    if (speed) speed.value = localStorage.getItem("aicee_voice_rate") || "1";
    const populate = () => {
        if (!select || !window.speechSynthesis) return;
        const selectedValue = localStorage.getItem("aicee_voice_uri") || "";
        select.replaceChildren(new Option("Default", ""));
        window.speechSynthesis.getVoices().forEach(voice => select.add(new Option(`${voice.name} (${voice.lang})`, voice.voiceURI)));
        select.value = selectedValue;
        if (selectedValue && select.value !== selectedValue) select.value = "";
    };
    populate();
    if (window.speechSynthesis) window.speechSynthesis.addEventListener("voiceschanged", populate);
}

function speakAIceeText(text, force = false) {
    const message = String(text || "").trim();
    if (!message || !window.speechSynthesis || (!force && document.getElementById("ai-voice-output")?.checked !== true)) return;
    lastAIceeSpeechText = message;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(message);
    const voiceUri = document.getElementById("ai-voice-select")?.value;
    const voice = window.speechSynthesis.getVoices().find(item => item.voiceURI === voiceUri);
    if (voice) { utterance.voice = voice; utterance.lang = voice.lang; }
    utterance.rate = Number(document.getElementById("ai-voice-speed")?.value || 1);
    window.speechSynthesis.speak(utterance);
}

function replayLastAIceeSpeech() {
    if (lastAIceeSpeechText) speakAIceeText(lastAIceeSpeechText, true);
}

// 8. I-send ang message sa AI
async function openPracticeHistory() {
    if (currentRole !== "student") return;
    const dialog = document.getElementById("solo-practice-dialog");
    const status = document.getElementById("solo-practice-status");
    const list = document.getElementById("solo-practice-history-list");
    document.getElementById("solo-practice-title").textContent = "Practice history";
    document.getElementById("solo-practice-form").hidden = true;
    list.replaceChildren();
    list.hidden = false;
    if (!dialog.open) dialog.showModal();
    const request = new AbortController();
    dialog.addEventListener("close", () => request.abort(), { once: true });
    status.textContent = "Loading your recent practice…";
    try {
        const response = await fetch("/ai/practice/history", { signal: request.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || "Could not load practice history.");
        if (request.signal.aborted) return;
        status.textContent = data.rows.length ? "Showing up to 50 attempts, with ready follow-ups first." : "No saved practice yet.";
        for (const row of data.rows) {
            const entry = document.createElement("li");
            entry.className = "rounded-xl border p-3";
            const question = document.createElement("strong");
            question.textContent = row.question;
            const result = document.createElement("p");
            const first = row.solved ? "Solved solo" : "Needs review";
            const review = row.reviewed_at
                ? (row.review_solved ? "Solved solo" : "Needs review")
                : (row.ready ? "Ready now" : `Available ${new Date(row.due_at).toLocaleString()}`);
            result.textContent = `First attempt: ${first} · Follow-up: ${review}`;
            entry.append(question, result);
            if (row.ready) {
                const button = document.createElement("button");
                button.type = "button";
                button.className = "aicee-primary-button mt-2";
                button.textContent = "Take follow-up";
                button.onclick = () => openSoloPractice(row.id);
                entry.append(button);
            }
            list.append(entry);
        }
    } catch (error) {
        if (!request.signal.aborted) status.textContent = error.message;
    }
}

async function openSoloPractice(reviewId = null) {
    if (currentRole !== "student") return;

    const dialog = document.getElementById("solo-practice-dialog");
    const status = document.getElementById("solo-practice-status");
    const form = document.getElementById("solo-practice-form");
    const fieldset = document.getElementById("solo-practice-options");
    const question = document.getElementById("solo-practice-question");
    const conversation = currentConversationId;
    form.hidden = true;
    form.onsubmit = null;
    fieldset.replaceChildren(question);
    document.getElementById("solo-practice-history-list").hidden = true;
    document.getElementById("solo-practice-title").textContent = reviewId ? "Solo follow-up" : "Solo practice";
    if (!dialog.open) dialog.showModal();
    if (!conversation && !reviewId) {
        status.textContent = "Start a study conversation first.";
        return;
    }

    const request = new AbortController();
    dialog.addEventListener("close", () => request.abort(), { once: true });
    const path = reviewId ? `/ai/practice/history/${reviewId}/review` : `/ai/conversations/${conversation}/practice`;
    status.textContent = reviewId ? "Loading your follow-up question…" : "Preparing a question from this chat…";
    try {
        const response = await fetch(path, { method: reviewId ? "GET" : "POST", signal: request.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || "Practice is temporarily unavailable.");
        if (request.signal.aborted) return;
        question.textContent = data.question;
        data.options.forEach((option, index) => {
            const label = document.createElement("label");
            label.className = "flex gap-3 items-start rounded-xl border p-3 cursor-pointer";
            const input = document.createElement("input");
            input.type = "radio";
            input.name = "choice";
            input.value = index;
            input.required = true;
            label.append(input, document.createTextNode(option));
            fieldset.append(label);
        });
        form.hidden = false;
        status.textContent = "Choose an answer. Feedback appears after you submit.";
        form.onsubmit = async event => {
            event.preventDefault();
            const button = form.querySelector('button[type="submit"]');
            const choice = Number(new FormData(form).get("choice"));
            button.disabled = true;
            try {
                const reply = await fetch(reviewId ? path : `${path}/answer`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ id: data.id, choice }),
                    signal: request.signal
                });
                const result = await reply.json();
                if (!reply.ok) throw new Error(result.message || "Could not check your answer.");
                if (request.signal.aborted) return;
                fieldset.disabled = true;
                button.hidden = true;
                const next = reviewId ? "Your result is saved in Practice history." : "Your follow-up will be ready in 24 hours.";
                status.textContent = `${result.solved ? "Solved solo." : "Needs review."} Correct answer: ${data.options[result.correct]}. ${result.explanation} ${next}`;
            } catch (error) {
                if (!request.signal.aborted) status.textContent = error.message;
            } finally {
                button.disabled = false;
            }
        };
        fieldset.disabled = false;
        form.querySelector('button[type="submit"]').hidden = false;
    } catch (error) {
        if (!request.signal.aborted) status.textContent = error.message || "Practice is temporarily unavailable.";
    }
}

async function sendAIMessage() {
    const input = document.getElementById("ai-input");
    if (!input || input.disabled || (!input.value.trim() && !aiPendingAttachments.length)) return;

    const chat = document.getElementById("ai-chat-log");
    const question = input.value.trim() || "Help me understand the attached learning material. Start with a guiding question.";
    const selectedAttachments = aiPendingAttachments.slice();
    const select = document.getElementById("ai-module-select");
    const moduleId = select?.value ? Number(select.value) : null;
    
    let selectedMaterial = null;
    if (typeof aiLearningMaterials !== "undefined" && Array.isArray(aiLearningMaterials)) {
        selectedMaterial = aiLearningMaterials.find(item => Number(item.id) === Number(moduleId));
    }

    if (!currentConversationId) {
        try {
            const createRes = await fetch("/ai/conversations", { method: "POST" });
            const createData = await createRes.json();
            if (createRes.ok && createData.success && createData.conversation) {
                currentConversationId = createData.conversation.id;
                await loadConversationsList(); // Update sidebar kapag may bagong chat
            } else {
                throw new Error("Could not start session.");
            }
        } catch (err) {
            appendAIChatMessage("model", "Sorry, could not initialize chat. Try again.", { fallback: true });
            return;
        }
    }

    setAIceeComposerBusy(true);
    const thinkingIndicator = typeof showAIceeThinkingIndicator === "function" ? showAIceeThinkingIndicator(selectedMaterial) : null;

    try {
        let response;
        if (selectedAttachments.length) {
            const form = new FormData();
            form.append("message", question);
            form.append("userId", String(currentUser.id));
            form.append("conversationId", String(currentConversationId));
            if (moduleId) form.append("moduleId", String(moduleId));
            selectedAttachments.forEach(item => form.append("attachments", item.file, item.file.name));
            const status = document.getElementById("ai-voice-status");
            if (status) status.textContent = "Uploading and reading attachments securely…";
            response = await fetch("/chat", { method: "POST", body: form });
        } else {
            response = await fetch("/chat", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ message: question, userId: currentUser.id, conversationId: currentConversationId, moduleId })
            });
        }

        const data = await response.json();
        thinkingIndicator?.remove();

        if (!response.ok) {
            appendAIChatMessage("model", String(data?.warning || data?.message || data?.reply || "Request failed."), { warning: response.status === 422, fallback: response.status !== 422 });
            return;
        }

        const attachmentNames = selectedAttachments.map(item => item.file.name);
        const shownQuestion = attachmentNames.length ? `${question}\n\nAttached: ${attachmentNames.join(", ")}` : question;
        appendAIChatMessage("user", shownQuestion, { moduleTitle: selectedMaterial?.title || null });
        input.value = "";
        for (const item of selectedAttachments) if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
        aiPendingAttachments = [];
        renderAIAttachmentPreview();
        const status = document.getElementById("ai-voice-status");
        if (status) status.textContent = "Attachments and recordings are used for this turn only.";
        if (data.warning) appendAIChatMessage("model", data.warning, { warning: true });
        appendAIChatMessage("model", String(data.reply || "No response."), { fallback: Boolean(data.fallback) });
        speakAIceeText(data.reply);
        if (chat) chat.scrollTop = chat.scrollHeight;
    } catch (error) {
        thinkingIndicator?.remove();
        appendAIChatMessage("model", error.message.includes("Failed to fetch") ? "AIcee is unavailable." : error.message, { fallback: true });
        if (chat) chat.scrollTop = chat.scrollHeight;
    } finally {
        setAIceeComposerBusy(false);
        input.focus();
    }
}

async function showUploadModal() {

    if (currentRole !== "teacher") {
        showLegacyAlert("Only teachers can upload modules.");
        return;
    }

    const modal = document.getElementById("upload-modal");

    if (!modal) {
        console.error("upload-modal not found");
        return;
    }

    modal.classList.remove("hidden");

    await Promise.all([loadSections(), populateModuleSubjectSelect(document.getElementById("module-subject"))]);
}

function closeUploadModal() {
    const modal = document.getElementById('upload-modal');
    if (modal) modal.classList.add('hidden');
}

async function showAssignmentModal() {

    if (currentRole !== "teacher") {

        showLegacyAlert(
            "Only teachers can create assignments."
        );

        return;
    }

    const modal =
        document.getElementById(
            "assignment-modal"
        );

    if (!modal) return;

    modal.classList.remove(
        "hidden"
    );

    await Promise.all([
        loadAssignmentSections(),
        loadAssignmentModules()
    ]);

}


function closeAssignmentModal() {

    const modal =
        document.getElementById(
            "assignment-modal"
        );

    if (modal) {
        modal.classList.add(
            "hidden"
        );
    }

}

function escapeHTML(value) {

    return String(value || "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");

}

function formatAssignmentDate(dateValue) {

    if (!dateValue) {
        return "No due date";
    }

    const date = new Date(dateValue);

    if (Number.isNaN(date.getTime())) {
        return String(dateValue);
    }

    return date.toLocaleString("en-PH", {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit"
    });
}

let selectedAssignmentForSubmission = null;


function viewAssignment(assignmentId) {

    const assignment =
        assignmentsList.find(
            item =>
                Number(item.id) ===
                Number(assignmentId)
        );

    if (!assignment) {

        showMessagePopup(
            "Assignment Not Found",
            "This assignment could not be found.",
            "error"
        );

        return;
    }

    /*
        Teacher: view details only.
    */

    if (currentRole === "teacher") {

        showMessagePopup(
            assignment.title,
            `${assignment.description || "No instructions provided."}

Due: ${formatAssignmentDate(assignment.due_date)}

Sections: ${assignment.assigned_sections || "No sections available."}`,
            "success"
        );

        return;
    }

    /*
        Student: open submission modal.
    */

    selectedAssignmentForSubmission =
        assignment;

    const modal =
        document.getElementById(
            "assignment-submission-modal"
        );

    const title =
        document.getElementById(
            "submission-assignment-title"
        );

    const description =
        document.getElementById(
            "submission-assignment-description"
        );

    const due =
        document.getElementById(
            "submission-assignment-due"
        );

    const answer =
        document.getElementById(
            "assignment-answer-text"
        );

    const fileInput =
        document.getElementById(
            "assignment-submission-file"
        );

    const message =
        document.getElementById(
            "assignment-submission-message"
        );

    if (
        !modal ||
        !title ||
        !description ||
        !due
    ) {

        console.error(
            "Assignment submission modal elements are missing."
        );

        return;
    }

    title.textContent =
        assignment.title;

    description.textContent =
        assignment.description ||
        "No instructions provided.";

    due.textContent =
        `Due: ${formatAssignmentDate(
            assignment.due_date
        )}`;

    if (answer) {
        answer.value = "";
    }

    if (fileInput) {
        fileInput.value = "";
    }

    if (message) {
        message.textContent = "";
    }

    modal.classList.remove("hidden");

}


function closeAssignmentSubmissionModal() {

    const modal =
        document.getElementById(
            "assignment-submission-modal"
        );

    if (modal) {
        modal.classList.add("hidden");
    }

    selectedAssignmentForSubmission =
        null;

}


async function submitAssignmentWork(event) {

    event.preventDefault();

    if (!selectedAssignmentForSubmission) {

        showMessagePopup(
            "Submission Error",
            "No assignment was selected.",
            "error"
        );

        return;
    }

    const answerInput =
        document.getElementById(
            "assignment-answer-text"
        );

    const fileInput =
        document.getElementById(
            "assignment-submission-file"
        );

    const message =
        document.getElementById(
            "assignment-submission-message"
        );

    const submitButton =
        document.getElementById(
            "assignment-submission-button"
        );

    const answerText =
        answerInput
            ? answerInput.value.trim()
            : "";

    const selectedFile =
        fileInput &&
        fileInput.files.length > 0
            ? fileInput.files[0]
            : null;

    if (!answerText && !selectedFile) {

        if (message) {

            message.textContent =
                "Please enter an answer or attach a file.";

            message.className =
                "text-sm text-center min-h-[20px] text-red-600";

        }

        return;
    }

    const formData =
        new FormData();

    formData.append(
        "assignment_id",
        selectedAssignmentForSubmission.id
    );

    formData.append(
        "student_id",
        currentUser.id
    );

    formData.append(
        "answer_text",
        answerText
    );

    if (selectedFile) {

        formData.append(
            "file",
            selectedFile
        );

    }

    if (submitButton) {

        submitButton.disabled = true;

        submitButton.innerHTML = `
            <i class="fa-solid fa-spinner fa-spin"></i>
            Submitting...
        `;

    }

    if (message) {
        message.textContent = "";
    }

    try {

        const response = await fetch(
            "/assignment-submissions",
            {
                method: "POST",
                body: formData
            }
        );

        const data =
            await response.json();

        if (
            !response.ok ||
            !data.success
        ) {

            throw new Error(
                data.message ||
                "Assignment submission failed."
            );

        }

        closeAssignmentSubmissionModal();

        showMessagePopup(
            "Assignment Submitted",
            "Your work was submitted successfully. Your teacher can now review it.",
            "success"
        );

        await loadAssignments();

    } catch (error) {

        console.error(
            "Submit assignment error:",
            error
        );

        if (message) {

            message.textContent =
                error.message;

            message.className =
                "text-sm text-center min-h-[20px] text-red-600";

        }

    } finally {

        if (submitButton) {

            submitButton.disabled = false;

            submitButton.innerHTML = `
                <i class="fa-solid fa-paper-plane"></i>
                Submit Work
            `;

        }

    }

}

async function loadAssignmentSections() {

    const container =
        document.getElementById(
            "assignment-section-list"
        );

    if (!container) {
        console.error(
            "assignment-section-list not found"
        );
        return;
    }

    container.innerHTML =
        `<p class="text-sm text-gray-500">Loading sections...</p>`;

    try {

        console.log(
            "Loading sections for teacher:",
            currentUser.id
        );

        const response = await fetch(
            `/sections?teacher_id=${currentUser.id}`
        );

        console.log(
            "Sections HTTP status:",
            response.status
        );

        const sections =
            await response.json();

        console.log(
            "Sections received:",
            sections
        );

        if (!response.ok) {
            throw new Error(
                sections.message ||
                "Failed to load sections."
            );
        }

        if (!Array.isArray(sections)) {
            throw new Error(
                "Sections response is not an array."
            );
        }

        container.innerHTML = "";

        if (sections.length === 0) {

            container.innerHTML = `
                <p class="text-sm text-gray-500">
                    No sections assigned to this teacher.
                </p>
            `;

            return;
        }

        sections.forEach(section => {

            const label =
                document.createElement(
                    "label"
                );

            label.className =
                "flex items-center gap-3 p-3 border border-gray-200 rounded-xl cursor-pointer hover:bg-blue-50";

            label.innerHTML = `
                <input
                    type="checkbox"
                    class="assignment-section-checkbox"
                    value="${section.id}"
                >

                <span class="text-sm text-gray-700">
                    ${section.section_name}
                </span>
            `;

            container.appendChild(label);

        });

    } catch (error) {

        console.error(
            "Assignment sections error:",
            error
        );

        container.innerHTML = `
            <p class="text-sm text-red-600">
                Failed to load sections:
                ${error.message}
            </p>
        `;

    }

}

async function loadAssignmentModules() {

    const select =
        document.getElementById(
            "assignment-module"
        );

    if (!select) return;

    select.innerHTML = `
        <option value="">
            No related module
        </option>
    `;

    try {

        const response = await fetch(
            `/dashboard/${currentUser.id}`
        );

        const data =
            await response.json();

        if (
            !response.ok ||
            !data.success
        ) {

            throw new Error(
                data.message ||
                "Failed to load modules."
            );

        }

        const modules =
            data.modules || [];

        modules.forEach(module => {

            const option =
                document.createElement(
                    "option"
                );

            option.value =
                module.id;

            option.textContent =
                module.title;

            select.appendChild(
                option
            );

        });

    } catch (error) {

        console.error(
            "Assignment modules error:",
            error
        );

    }

}

    async function createAssignment(event) {
        

    event.preventDefault();

    const titleInput =
        document.getElementById(
            "assignment-title"
        );

    const descriptionInput =
        document.getElementById(
            "assignment-description"
        );

    const moduleSelect =
        document.getElementById(
            "assignment-module"
        );

    const dueDateInput =
        document.getElementById(
            "assignment-due-date"
        );

    const title =
        titleInput.value.trim();

    const description =
        descriptionInput.value.trim();

    const moduleId =
        moduleSelect.value;

    const dueDate =
        dueDateInput.value;

    const selectedSections =
        Array.from(
            document.querySelectorAll(
                ".assignment-section-checkbox:checked"
            )
        ).map(
            checkbox =>
                Number(checkbox.value)
        );

    if (!title) {

        showLegacyAlert(
            "Please enter an assignment title."
        );

        return;
    }

    if (!dueDate) {

        showLegacyAlert(
            "Please select a due date."
        );

        return;
    }

    if (
        selectedSections.length === 0
    ) {

        showLegacyAlert(
            "Please select at least one section."
        );

        return;
    }

    const submitButton =
        document.getElementById(
            "create-assignment-submit"
        );

    if (submitButton) {

        submitButton.disabled = true;

        submitButton.textContent =
            "Creating...";

    }

    try {

        const response = await fetch(
            "/assignments",
            {
                method: "POST",

                headers: {
                    "Content-Type":
                        "application/json"
                },

                body: JSON.stringify({
                    title: title,
                    description: description,

                    module_id:
                        moduleId
                            ? Number(moduleId)
                            : null,

                    teacher_id:
                        currentUser.id,

                    due_date:
                        dueDate,

                    sections:
                        selectedSections
                })
            }
        );

        const data =
            await response.json();

        console.log(
            "Create assignment response:",
            data
        );

        if (
            !response.ok ||
            !data.success
        ) {

            showLegacyAlert(
                "❌ " +
                (
                    data.message ||
                    "Assignment creation failed."
                )
            );

            return;
        }

        showLegacyAlert(
            "✅ Assignment created successfully!"
        );

        const form =
            document.getElementById(
                "assignment-form"
            );

        if (form) {
            form.reset();
        }

        closeAssignmentModal();

        await loadAssignments();

    } catch (error) {

        console.error(
            "Create assignment error:",
            error
        );

        showLegacyAlert(
            "❌ Cannot connect to the server."
        );

    } finally {

        if (submitButton) {

            submitButton.disabled =
                false;

            submitButton.textContent =
                "Create Assignment";

        }

    }

}

async function loadAssignments() {

    const container =
        document.getElementById(
            "assignments-list"
        );

    if (container) {

        container.innerHTML = `
            <div class="bg-white border rounded-3xl p-8 text-gray-500">
                Loading assignments...
            </div>
        `;

    }

    try {

        let endpoint;

        if (currentRole === "teacher") {

            endpoint =
                `/assignments/teacher/${currentUser.id}`;

        } else {

            endpoint =
                `/assignments/student/${currentUser.id}`;

        }

        const response =
            await fetch(endpoint);

        const data =
            await response.json();

        console.log(
            "Assignments response:",
            data
        );

        if (
            !response.ok ||
            !data.success
        ) {

            throw new Error(
                data.message ||
                "Assignments failed to load."
            );

        }

        assignmentsList =
            data.assignments || [];

        populateAssignments();

    } catch (error) {

        console.error(
            "Load assignments error:",
            error
        );

        assignmentsList = [];

        if (container) {

            container.innerHTML = `
                <div class="bg-red-50 text-red-600 rounded-3xl p-8">
                    Failed to load assignments.
                </div>
            `;

        }

    }

}

async function loadSections() {

    const container = document.getElementById("section-list");

    if (!container) {
        console.error("section-list not found");
        return;
    }

    container.innerHTML =
        `<p class="text-sm text-gray-500">Loading sections...</p>`;

    try {

        const response = await fetch(
            `/sections?teacher_id=${currentUser.id}`
        );

        const sections = await response.json();

        if (!response.ok) {
            throw new Error(
                sections.message || "Failed to load sections."
            );
        }

        if (!Array.isArray(sections)) {
            throw new Error("Sections response is not an array.");
        }

        container.innerHTML = "";

        if (sections.length === 0) {
            container.innerHTML = `
                <p class="text-sm text-gray-500">
                    No sections assigned to this teacher.
                </p>
            `;
            return;
        }

        sections.forEach(section => {
            const label = document.createElement("label");

            label.className =
                "flex items-center gap-3 p-3 border border-gray-200 rounded-xl cursor-pointer hover:bg-blue-50";

            label.innerHTML = `
                <input
                    type="checkbox"
                    class="section-checkbox"
                    value="${section.id}"
                >

                <span class="text-sm text-gray-700">
                    ${escapeHTML(section.section_name)}
                </span>
            `;

            container.appendChild(label);
        });

    } catch (error) {

        console.error("Load sections error:", error);

        container.innerHTML = `
            <p class="text-sm text-red-600">
                Failed to load sections: ${escapeHTML(error.message)}
            </p>
        `;
    }
}

async function fetchModuleSubjects() {
    const response = await fetch("/subjects");
    const data = await response.json();
    if (!response.ok || !data.success) throw new Error(data.message || "Failed to load subjects.");
    return data.subjects;
}

async function populateModuleSubjectSelect(select, selectedId) {
    select.disabled = true;
    select.replaceChildren(new Option("Loading subjects…", ""));
    try {
        const subjects = await fetchModuleSubjects();
        if (!subjects.length) {
            select.replaceChildren(new Option("No subjects yet. Ask your administrator.", ""));
            return;
        }
        select.replaceChildren(new Option("Select subject", ""), ...subjects.map(subject => new Option(subject.name, subject.id)));
        select.value = String(selectedId ?? "");
        select.disabled = false;
    } catch (error) {
        select.replaceChildren(new Option(error.message, ""));
    }
}

async function loadAdminModuleSubjects() {
    const list = document.getElementById("module-subject-admin-list");
    try {
        const subjects = await fetchModuleSubjects();
        list.replaceChildren(...subjects.map(subject => {
            const item = document.createElement("li");
            item.textContent = subject.name;
            return item;
        }));
        if (!subjects.length) list.textContent = "No subjects yet.";
    } catch (error) {
        list.textContent = error.message;
    }
}

async function addModuleSubject(event) {
    event.preventDefault();
    const button = event.currentTarget.querySelector('button[type="submit"]');
    const input = document.getElementById("new-module-subject");
    const status = document.getElementById("module-subject-admin-status");
    button.disabled = true;
    status.textContent = "";
    try {
        const response = await fetch("/subjects", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: input.value.trim() })
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || "Failed to add the subject.");
        input.value = "";
        status.textContent = "Subject added.";
        await loadAdminModuleSubjects();
    } catch (error) {
        status.textContent = error.message;
    } finally {
        button.disabled = false;
    }
}

async function openModuleSubjectEditor(id) {
    const module = sampleModules.find(item => Number(item.id) === id);
    if (!module) return;
    const dialog = document.getElementById("edit-module-subject-dialog");
    dialog.dataset.moduleId = String(id);
    document.getElementById("edit-module-subject-status").textContent = "";
    dialog.showModal();
    await populateModuleSubjectSelect(document.getElementById("edit-module-subject"), module.subjectId);
}

async function saveModuleSubject(event) {
    event.preventDefault();
    const dialog = event.currentTarget.closest("dialog");
    const select = document.getElementById("edit-module-subject");
    if (select.disabled || !select.value) return;
    const button = event.currentTarget.querySelector('button[type="submit"]');
    const status = document.getElementById("edit-module-subject-status");
    button.disabled = true;
    status.textContent = "";
    try {
        const response = await fetch(`/module/${Number(dialog.dataset.moduleId)}/subject`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ subject_id: select.value })
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || "Failed to update the module subject.");
        dialog.close();
        await loadDashboard();
        populateModules();
    } catch (error) {
        status.textContent = error.message;
    } finally {
        button.disabled = false;
    }
}

async function fakeUpload() {
    const file = document.getElementById("module-file").files[0];
    const title = document.getElementById("module-title").value.trim();
    const subject = document.getElementById("module-subject");
    const description = document.getElementById("module-description").value;
    const sections = document.querySelectorAll(".section-checkbox:checked");
    if (!file || !title || !subject.value || subject.disabled || !sections.length) {
        showMessagePopup("Module details required", "Enter a title, choose a subject and file, and select at least one section.", "error");
        return;
    }

    const formData = new FormData();
    formData.append("file", file);
    formData.append("title", title);
    formData.append("description", description);
    formData.append("subject_id", subject.value);
    formData.append("teacher_id", currentUser.id);
    sections.forEach(section => formData.append("sections", section.value));

    const button = document.getElementById("module-upload-button");
    button.disabled = true;
    try {
        const response = await fetch("/upload-module", { method: "POST", body: formData });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data?.success) throw new Error(data?.message || "Upload failed. Check the file type and size.");
        closeUploadModal();
        showMessagePopup("Module Uploaded", "The learning module was uploaded successfully.", "success");
        await loadDashboard();
        populateModules();
    } catch (error) {
        showMessagePopup("Upload Failed", error.message, "error");
    } finally {
        button.disabled = false;
    }
}

async function viewModule(id) {
    try {
        const response = await fetch(`/modules/${id}/file`);
        if (!response.ok) {
            const data = await response.json().catch(() => null);
            throw new Error(data?.message || "The module file could not be loaded.");
        }
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        const module = sampleModules.find(item => Number(item.id) === id);
        link.download = String(module?.file || "").split("?")[0].split("/").pop() || module?.title || "module";
        link.href = url;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        return true;
    } catch (error) {
        showMessagePopup("Module File", error.message, "error");
        return false;
    }
}

async function openStudentModule(moduleId, currentProgress) {
    if (!await viewModule(moduleId)) return;
    if ((Number(currentProgress) || 0) < 25) await updateModuleProgress(moduleId, 25);
}

async function completeModule(moduleId) {

    const confirmed =
        await showConfirmPopup({
            title: "Complete Module?",
            message:
                "This module will be marked as completed.",
            confirmText: "Mark Complete",
            cancelText: "Cancel",
            type: "info"
        });

    if (!confirmed) {
        return;
    }

    await updateModuleProgress(
        moduleId,
        100
    );

}


async function updateModuleProgress(moduleId, progress) {

    try {

        const response = await fetch(
            "/module-progress",
            {
                method: "PUT",

                headers: {
                    "Content-Type": "application/json"
                },

                body: JSON.stringify({
                    student_id: currentUser.id,
                    module_id: moduleId,
                    progress: progress
                })
            }
        );

        const data = await response.json();

        console.log(
            "Progress response:",
            data
        );

        if (!response.ok || !data.success) {

            showLegacyAlert(
                "❌ " +
                (
                    data.message ||
                    "Progress update failed."
                )
            );

            return;

        }

        await loadDashboard();

    } catch (error) {

        console.error(
            "Progress update error:",
            error
        );

        showLegacyAlert(
            "❌ Cannot connect to the server."
        );

    }

}

function animatePage(element) {
    if (!element) return;

    element.classList.remove("page-enter");

    const children =
        Array.from(element.children || []);

    children.forEach((child, index) => {
        child.classList.remove(
            "aicee-stagger-item"
        );

        child.style.setProperty(
            "--aicee-stagger-delay",
            `${Math.min(index, 10) * 45}ms`
        );

        child.classList.add(
            "aicee-stagger-item"
        );
    });

    void element.offsetWidth;

    element.classList.add("page-enter");
}

async function showProfileMenu() {
    await navigateTo("profile");
}

function closeMobileSidebar() {

    const sidebar =
        document.getElementById("sidebar");

    const overlay =
        document.getElementById(
            "mobile-sidebar-overlay"
        );

    if (sidebar) {
        sidebar.classList.add(
            "-translate-x-full"
        );
    }

    if (overlay) {
        overlay.classList.add("hidden");
    }
}


function toggleMobileSidebar() {

    const sidebar =
        document.getElementById("sidebar");

    const overlay =
        document.getElementById(
            "mobile-sidebar-overlay"
        );

    if (!sidebar || !overlay) {
        return;
    }

    const isClosed =
        sidebar.classList.contains(
            "-translate-x-full"
        );

    if (isClosed) {
        sidebar.classList.remove(
            "-translate-x-full"
        );
        overlay.classList.remove("hidden");
    } else {
        closeMobileSidebar();
    }
}


async function loadTeacherStudentProgress() {

    const container = document.getElementById(
        "teacher-students-list"
    );

    if (!container) return;

    container.innerHTML = `
        <div class="bg-white border rounded-3xl p-6">
            Loading student progress...
        </div>
    `;

    try {

        const response = await fetch(
            `/teacher-student-progress/${currentUser.id}`
        );

        const data = await response.json();

        if (!response.ok || !data.success) {

            container.innerHTML = `
                <div class="bg-red-50 text-red-600 rounded-3xl p-6">
                    ${
                        data.message ||
                        "Failed to load students."
                    }
                </div>
            `;

            return;

        }

        const rows = data.students || [];

        if (rows.length === 0) {

            container.innerHTML = `
                <div class="bg-white border rounded-3xl p-8 text-center text-gray-500">
                    No student progress found yet.
                </div>
            `;

            return;

        }

        const sections = {};

        rows.forEach(row => {

            if (!sections[row.section_name]) {
                sections[row.section_name] = {};
            }

            if (
                !sections[row.section_name][
                    row.student_id
                ]
            ) {
                sections[row.section_name][
                    row.student_id
                ] = {
                    name: row.student_name,
                    modules: []
                };
            }

            sections[row.section_name][
                row.student_id
            ].modules.push({
                title: row.module_title,
                progress:
                    Number(row.progress) || 0
            });

        });

        container.innerHTML = "";

        Object.entries(sections).forEach(
            ([sectionName, students]) => {

                const sectionCard =
                    document.createElement("div");

                sectionCard.className =
                    "bg-white border border-gray-100 rounded-3xl p-6";

                let studentsHTML = "";

                Object.values(students).forEach(
                    student => {

                        let modulesHTML = "";

                        student.modules.forEach(
                            module => {

                                modulesHTML += `
                                    <div class="mt-4">
                                        <div class="flex justify-between text-sm mb-2">

                                            <span class="text-gray-700">
                                                ${module.title}
                                            </span>

                                            <span class="font-semibold">
                                                ${module.progress}%
                                            </span>

                                        </div>

                                        <div class="h-2 bg-gray-100 rounded-full overflow-hidden">

                                            <div
                                                class="h-2 bg-blue-600 rounded-full"
                                                style="width: ${module.progress}%">
                                            </div>

                                        </div>
                                    </div>
                                `;

                            }
                        );

                        studentsHTML += `
                            <div class="border-t first:border-t-0 py-5 first:pt-0">

                                <h4 class="font-semibold text-gray-900">
                                    ${student.name}
                                </h4>

                                ${modulesHTML}

                            </div>
                        `;

                    }
                );

                sectionCard.innerHTML = `
                    <h3 class="text-lg font-bold text-blue-600 mb-5">
                        ${sectionName}
                    </h3>

                    ${studentsHTML}
                `;

                container.appendChild(
                    sectionCard
                );

            }
        );

    } catch (error) {

        console.error(
            "Student progress error:",
            error
        );

        container.innerHTML = `
            <div class="bg-red-50 text-red-600 rounded-3xl p-6">
                Cannot connect to the server.
            </div>
        `;

    }

}

async function checkDiagnosticQuiz() {
    if (
        currentRole !== "student" ||
        !currentUser?.id
    ) {
        return;
    }

    /*
        diagnostic_completed means the student has completed
        at least one diagnostic. It does NOT permanently disable
        future weekly diagnostics.
    */
    await loadDiagnosticProfileData();

    if (!diagnosticStatus.can_take) {
        return;
    }

    const recurring =
        diagnosticStatus.has_completed;

    const accepted =
        await showConfirmPopup({
            title:
                recurring
                    ? "Your Weekly Diagnostic Is Ready"
                    : "Set Up Your Learning Profile?",

            message:
                recurring
                    ? "A new ungraded diagnostic is available. This week's questions are rotated so AIcee can update your learning profile using fresh evidence."
                    : "Would you like to take a short, ungraded diagnostic assessment? Your answers will help AIcee identify your current strengths and areas that may need more review.",

            confirmText:
                recurring
                    ? "Take Weekly Diagnostic"
                    : "Take the Quiz",

            cancelText:
                "Maybe Later",

            type:
                "quiz"
        });

    if (accepted) {
        await loadDiagnosticQuiz();
    }
}


async function loadDiagnosticQuiz() {
    const modal = document.getElementById(
        "diagnostic-modal"
    );

    const container = document.getElementById(
        "diagnostic-questions-container"
    );

    if (!modal || !container) return;

    currentDiagnosticSetToken = "";

    modal.classList.remove("hidden");

    container.innerHTML = `
        <p class="text-gray-500">
            Preparing this week's diagnostic questions...
        </p>
    `;

    try {
        const response = await fetch(
            "/diagnostic-questions"
        );

        const data = await response.json();

        if (!response.ok || !data.success) {
            if (
                data.code ===
                "DIAGNOSTIC_COOLDOWN"
            ) {
                const next =
                    data.next_available_at
                        ? new Date(
                            data.next_available_at
                        ).toLocaleString()
                        : "later";

                container.innerHTML = `
                    <div class="rounded-2xl bg-amber-50 border border-amber-100 p-5 text-amber-700">
                        Your next diagnostic will be available on ${next}.
                    </div>
                `;

                await loadDiagnosticProfileData();
                return;
            }

            container.innerHTML = `
                <p class="text-red-600">
                    ${
                        data.message ||
                        "Failed to load questions."
                    }
                </p>
            `;

            return;
        }

        const questions =
            Array.isArray(data.questions)
                ? data.questions
                : [];

        currentDiagnosticSetToken =
            String(
                data.diagnostic_set_token ||
                ""
            );

        if (
            !questions.length ||
            !currentDiagnosticSetToken
        ) {
            container.innerHTML = `
                <p class="text-red-600">
                    A valid diagnostic question set could not be prepared.
                </p>
            `;

            return;
        }

        const warningSubjects =
            Array.isArray(
                data.rotation_warning_subjects
            )
                ? data.rotation_warning_subjects
                : [];

        container.innerHTML = `
            <div class="diagnostic-info-card rounded-2xl bg-blue-50 border border-blue-100 p-4 mb-5 text-sm text-blue-700">
                <strong>Fresh weekly set:</strong>
                AIcee prioritizes questions you have not answered before and avoids questions from your immediately previous diagnostic whenever the question bank allows it.

                ${
                    warningSubjects.length
                        ? `
                            <div class="mt-2 text-amber-700">
                                Some subjects need a larger question bank to guarantee zero immediate repeats:
                                ${warningSubjects.join(", ")}.
                            </div>
                        `
                        : ""
                }
            </div>
        `;

        questions.forEach(
            (question, index) => {
                const questionCard =
                    document.createElement(
                        "div"
                    );

                questionCard.className =
                    "diagnostic-question-card border border-gray-200 rounded-3xl p-6";

                questionCard.innerHTML = `
                    <p class="text-xs uppercase tracking-widest text-blue-600 font-semibold">
                        ${question.subject}
                    </p>

                    <h3 class="font-semibold text-gray-900 mt-2 mb-5">
                        ${index + 1}. ${question.question}
                    </h3>

                    <div class="space-y-3">
                        ${createDiagnosticOption(
                            question.id,
                            "A",
                            question.option_a
                        )}

                        ${createDiagnosticOption(
                            question.id,
                            "B",
                            question.option_b
                        )}

                        ${createDiagnosticOption(
                            question.id,
                            "C",
                            question.option_c
                        )}

                        ${createDiagnosticOption(
                            question.id,
                            "D",
                            question.option_d
                        )}
                    </div>
                `;

                container.appendChild(
                    questionCard
                );
            }
        );
    } catch (error) {
        console.error(
            "Diagnostic load error:",
            error
        );

        container.innerHTML = `
            <p class="text-red-600">
                Cannot connect to the server.
            </p>
        `;
    }
}


function createDiagnosticOption(
    questionId,
    optionLetter,
    optionText
) {

    return `
        <label class="flex items-center gap-3 border border-gray-200 rounded-2xl p-4 cursor-pointer hover:bg-blue-50">

            <input
                type="radio"
                name="question-${questionId}"
                value="${optionLetter}"
                class="diagnostic-answer"
                data-question-id="${questionId}"
            >

            <span class="font-semibold">
                ${optionLetter}.
            </span>

            <span>
                ${optionText}
            </span>

        </label>
    `;

}

async function submitDiagnosticQuiz(event) {
    event.preventDefault();

    const answerInputs =
        document.querySelectorAll(
            ".diagnostic-answer:checked"
        );

    const questionCards =
        document.querySelectorAll(
            "#diagnostic-questions-container .diagnostic-question-card"
        );

    if (
        answerInputs.length !==
        questionCards.length
    ) {
        showMessagePopup(
            "Incomplete Quiz",
            "Please answer every question before submitting your diagnostic quiz.",
            "warning"
        );

        return;
    }

    if (!currentDiagnosticSetToken) {
        showMessagePopup(
            "Diagnostic Set Expired",
            "Please reopen the diagnostic assessment to get a fresh question set.",
            "warning"
        );

        return;
    }

    const answers =
        Array.from(
            answerInputs
        ).map(input => ({
            question_id:
                Number(
                    input.dataset.questionId
                ),

            selected_option:
                input.value
        }));

    try {
        const response = await fetch(
            "/diagnostic-submit",
            {
                method: "POST",

                headers: {
                    "Content-Type":
                        "application/json"
                },

                body: JSON.stringify({
                    student_id:
                        currentUser.id,

                    diagnostic_set_token:
                        currentDiagnosticSetToken,

                    answers
                })
            }
        );

        const data = await response.json();

        if (!response.ok || !data.success) {
            if (
                data.code ===
                    "DIAGNOSTIC_COOLDOWN" ||
                data.code ===
                    "DIAGNOSTIC_SET_EXPIRED"
            ) {
                currentDiagnosticSetToken = "";

                showMessagePopup(
                    "Diagnostic Not Available",
                    data.message ||
                        "Please reopen the diagnostic assessment.",
                    "warning"
                );

                await loadDiagnosticProfileData();
                return;
            }

            showLegacyAlert(
                "❌ " +
                (
                    data.message ||
                    "Diagnostic submission failed."
                )
            );

            return;
        }

        currentDiagnosticSetToken = "";

        /*
            This flag now means "has completed at least
            one diagnostic", not "never take another one".
        */
        currentUser.diagnostic_completed = 1;

        currentUser.role =
            String(
                currentUser.role
            ).toLowerCase();

        localStorage.setItem(
            "user",
            JSON.stringify(currentUser)
        );

        document
            .getElementById(
                "diagnostic-modal"
            )
            ?.classList.add("hidden");

        const results =
            Array.isArray(data.results)
                ? data.results
                : [];

        const totalCorrect =
            results.reduce(
                (sum, result) =>
                    sum +
                    Number(
                        result.score || 0
                    ),
                0
            );

        const totalQuestions =
            results.reduce(
                (sum, result) =>
                    sum +
                    Number(
                        result.total_questions ||
                        0
                    ),
                0
            );

        const overallPercentage =
            totalQuestions > 0
                ? Math.round(
                    (
                        totalCorrect /
                        totalQuestions
                    ) * 100
                )
                : 0;

        const subjectScores =
            results
                .map(
                    result =>
                        `${result.subject}: ` +
                        `${result.score}/${result.total_questions} ` +
                        `(${result.percentage}%)`
                )
                .join("\n");

        const nextText =
            data.next_available_at
                ? `

Next weekly diagnostic:
${new Date(
    data.next_available_at
).toLocaleString()}`
                : "";

        showMessagePopup(
            "Diagnostic Quiz Results",
            `Overall Score: ${totalCorrect}/${totalQuestions} (${overallPercentage}%)

${subjectScores}

AIcee will use these results to update your learning profile.${nextText}`,
            "success"
        );

        await loadDashboard();
        await loadDiagnosticProfileData();

        navigateTo("dashboard");

        console.log(
            "Diagnostic results:",
            data.results
        );
    } catch (error) {
        console.error(
            "Diagnostic submit error:",
            error
        );

        showLegacyAlert(
            "❌ Cannot connect to the server."
        );
    }
}


async function skipDiagnosticQuiz() {
    const confirmed =
        await showConfirmPopup({
            title: "Skip Diagnostic Quiz?",
            message:
                "You can answer this later, but AIcee may not be able to fully personalize your learning experience yet.",
            confirmText: "Skip for Now",
            cancelText: "Continue Quiz",
            type: "warning"
        });

    if (!confirmed) {
        return;
    }

    currentDiagnosticSetToken = "";

    const modal = document.getElementById(
        "diagnostic-modal"
    );

    if (modal) {
        modal.classList.add("hidden");
    }
}


async function openDiagnosticQuiz() {
    await loadDiagnosticProfileData();

    if (!diagnosticStatus.can_take) {
        const next =
            diagnosticStatus.next_available_at
                ? new Date(
                    diagnosticStatus.next_available_at
                ).toLocaleString()
                : "later";

        showMessagePopup(
            "Next Diagnostic Not Yet Available",
            `Your learning profile is up to date. Your next diagnostic will be available on ${next}.`,
            "warning"
        );

        return;
    }

    const accepted =
        await showConfirmPopup({
            title:
                diagnosticStatus.has_completed
                    ? "Take Weekly Diagnostic?"
                    : "Take Diagnostic Assessment?",

            message:
                diagnosticStatus.has_completed
                    ? "This week's assessment uses a rotated question set and is not graded. The results will update your diagnostic history and AIcee learning profile."
                    : "This assessment is not graded. Its results will create your initial AIcee learning profile.",

            confirmText:
                "Start Assessment",

            cancelText:
                "Not Now",

            type:
                "quiz"
        });

    if (accepted) {
        await loadDiagnosticQuiz();
    }
}


/* =========================================
   ADMIN CONTROL CENTER
========================================= */

let adminAccountsCache = [];
let adminSectionsCache = [];

function adminEscape(value) {
    return escapeHTML(String(value ?? ""));
}

async function loadAdminOverview() {
    if (currentRole !== "admin") return;

    const dbStatus = document.getElementById("admin-db-status");

    try {
        if (dbStatus) {
            dbStatus.innerHTML = '<span class="w-2 h-2 bg-amber-500 rounded-full"></span> Database Checking';
            dbStatus.className = "inline-flex items-center gap-2 px-4 py-2 bg-amber-50 text-amber-700 rounded-2xl text-sm font-semibold";
        }

        const response = await fetch("/admin/overview");
        const data = await response.json();

        if (!response.ok || !data.success) {
            throw new Error(data.message || "Failed to load admin dashboard.");
        }

        const setText = (id, value) => {
            const el = document.getElementById(id);
            if (el) el.textContent = String(value ?? 0);
        };

        setText("admin-total-students", data.stats?.students || 0);
        setText("admin-total-teachers", data.stats?.teachers || 0);
        setText("admin-total-sections", data.stats?.sections || 0);
        setText("admin-ai-profiles-ready", data.stats?.ai_profiles_ready || 0);

        if (dbStatus) {
            dbStatus.innerHTML = '<span class="w-2 h-2 bg-blue-500 rounded-full"></span> Database Connected';
            dbStatus.className = "inline-flex items-center gap-2 px-4 py-2 bg-blue-50 text-blue-700 rounded-2xl text-sm font-semibold";
        }
    } catch (error) {
        console.error("Admin overview error:", error);
        if (dbStatus) {
            dbStatus.innerHTML = '<span class="w-2 h-2 bg-red-500 rounded-full"></span> Database Error';
            dbStatus.className = "inline-flex items-center gap-2 px-4 py-2 bg-red-50 text-red-700 rounded-2xl text-sm font-semibold";
        }
    }
}

function downloadRosterCsvTemplate() {
    const csv = "Student Number,Complete Name,Grade Level,Section,School Email\r\n";
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "aicee-student-roster-template.csv";
    link.click();
    URL.revokeObjectURL(link.href);
}

function renderRosterPreview(rows) {
    const container = document.getElementById("roster-preview-rows");
    if (!container) return;
    rosterPreviewRows = Array.isArray(rows) ? rows : [];
    if (!rosterPreviewRows.length) {
        container.innerHTML = '<p class="p-4 text-sm text-gray-500">The CSV has no student rows.</p>';
        return;
    }
    container.innerHTML = `
        <table class="min-w-full text-xs sm:text-sm">
            <thead class="bg-slate-50 text-slate-600"><tr><th class="text-left p-3">Row</th><th class="text-left p-3">Student</th><th class="text-left p-3">Grade / Section</th><th class="text-left p-3">Check</th></tr></thead>
            <tbody>${rosterPreviewRows.map(row => {
                const rowNumber = Number(row.row_number);
                const decision = rosterDecisionMap[String(rowNumber)];
                const possible = Array.isArray(row.possible_matches) ? row.possible_matches : [];
                const needsReview = Boolean(row.requires_identity_review) && decision === undefined;
                const decisionControl = possible.length && row.requires_identity_review ? `
                    <label class="block mt-2"><span class="sr-only">Choose whether to match this legacy student account or create a new account</span><select onchange="setRosterDecision(${rowNumber}, this.value)" class="aicee-input-shell px-3 py-2 w-full text-xs"><option value="">Review possible existing account(s)…</option><option value="new" ${decision === "new" ? "selected" : ""}>Create a new account (confirmed by admin)</option>${possible.map(candidate => `<option value="${Number(candidate.id)}" ${String(decision) === String(candidate.id) ? "selected" : ""} ${candidate.account_status !== "active" ? "disabled" : ""}>Match ${adminEscape(candidate.name)} · ${adminEscape(candidate.section_name)} · ${adminEscape(candidate.email || "no email")}${candidate.account_status !== "active" ? ` · ${adminEscape(candidate.account_status)}` : ""}</option>`).join("")}</select></label>` : "";
                let statusMarkup = "";
                if (row.errors?.length) {
                    statusMarkup = `<span class="font-semibold text-rose-700">${row.errors.map(adminEscape).join("<br>")}</span>`;
                } else if (needsReview) {
                    statusMarkup = `<span class="font-semibold text-amber-800">Possible existing account found. Choose a match, or confirm this is a new student.</span>`;
                } else if (decision === "new") {
                    statusMarkup = `<span class="font-semibold text-emerald-700">New student account confirmed</span>`;
                } else if (decision && decision !== "new") {
                    const selected = possible.find(candidate => String(candidate.id) === String(decision));
                    statusMarkup = `<span class="font-semibold text-emerald-700">Will preserve and match existing account${selected ? `: ${adminEscape(selected.name)}` : ""}</span>`;
                } else if (row.match_type) {
                    statusMarkup = `<span class="font-semibold text-emerald-700">Matches an existing student account by exact email</span>`;
                } else {
                    statusMarkup = `<span class="font-semibold text-emerald-700">No similar legacy name found; ready as a new account</span>`;
                }
                return `
                <tr class="border-t border-gray-100 align-top">
                    <td class="p-3 text-gray-500">${rowNumber || "—"}</td>
                    <td class="p-3"><strong>${adminEscape(row.name)}</strong><div class="text-gray-500">${adminEscape(row.student_number)}</div><div class="text-[11px] text-gray-400">${adminEscape(row.school_email || "No school email")}</div></td>
                    <td class="p-3">${adminEscape(row.grade_level)}<div class="text-gray-500">${adminEscape(row.section)}</div></td>
                    <td class="p-3">${statusMarkup}${decisionControl}</td>
                </tr>`;
            }).join("")}</tbody>
        </table>`;
    updateRosterPreviewImportState();
}

function updateRosterPreviewImportState(serverSummary = null) {
    const commit = document.getElementById("roster-commit-button");
    const status = document.getElementById("roster-import-status");
    const summary = document.getElementById("roster-preview-summary");
    const confirmRow = document.getElementById("roster-new-confirm-row");
    const confirmCheckbox = document.getElementById("roster-new-confirm");
    const rows = rosterPreviewRows;
    const invalid = rows.filter(row => row.errors?.length).length;
    const unresolved = rows.filter(row => row.requires_identity_review && rosterDecisionMap[String(row.row_number)] === undefined).length;
    const newAccountCount = rows.filter(row => {
        if (row.errors?.length) return false;
        const decision = rosterDecisionMap[String(row.row_number)];
        if (decision === "new" || row.match_type === "administrator_confirmed_new_account") return true;
        if (decision && decision !== "new") return false;
        return !row.match_type && !(Array.isArray(row.possible_matches) && row.possible_matches.length);
    }).length;
    const needsNewAccountConfirmation = newAccountCount > 0;
    if (confirmRow) {
        confirmRow.classList.toggle("hidden", !needsNewAccountConfirmation);
        confirmRow.classList.toggle("flex", needsNewAccountConfirmation);
    }
    if (!needsNewAccountConfirmation && confirmCheckbox) confirmCheckbox.checked = false;
    const newAccountsConfirmed = !needsNewAccountConfirmation || Boolean(confirmCheckbox?.checked);
    rosterPreviewReady = rows.length > 0 && invalid === 0 && unresolved === 0 && newAccountsConfirmed;
    if (commit) commit.disabled = !rosterPreviewReady;
    if (summary) summary.textContent = `${rows.length - invalid - unresolved} ready · ${newAccountCount} new accounts · ${invalid} need fixing · ${unresolved} account matches need review · ${rows.length} total`;
    if (status && document.getElementById("roster-preview-panel")?.classList.contains("hidden") === false) {
        status.className = `text-sm min-h-5 ${rosterPreviewReady ? "text-emerald-700" : "text-amber-800"}`;
        status.textContent = rosterPreviewReady
            ? "Every roster row is checked. Importing will create one-time activation codes."
            : needsNewAccountConfirmation && !newAccountsConfirmed
                ? "Review the unmatched rows and confirm that these are genuinely new students before importing. No records have been saved yet."
                : "Resolve data errors and review possible legacy-account matches before importing. No records have been saved yet.";
    }
}

function setRosterDecision(rowNumber, value) {
    const key = String(Number(rowNumber));
    if (value) rosterDecisionMap[key] = value;
    else delete rosterDecisionMap[key];
    renderRosterPreview(rosterPreviewRows);
}

async function previewStudentRoster(event) {
    event.preventDefault();
    const file = document.getElementById("roster-csv-file")?.files?.[0];
    const status = document.getElementById("roster-import-status");
    const panel = document.getElementById("roster-preview-panel");
    const button = document.getElementById("roster-preview-button");
    if (!file) {
        if (status) status.textContent = "Choose a CSV file first.";
        return;
    }
    rosterPreviewFile = file;
    rosterDecisionMap = {};
    rosterPreviewRows = [];
    rosterPreviewReady = false;
    const confirmCheckbox = document.getElementById("roster-new-confirm");
    if (confirmCheckbox) confirmCheckbox.checked = false;
    if (button) button.disabled = true;
    if (status) status.textContent = "Checking CSV rows and matching existing records…";
    document.getElementById("activation-cards-panel")?.classList.add("hidden");
    try {
        const body = new FormData();
        body.append("roster", file);
        const response = await fetch("/admin/student-roster/preview", { method: "POST", body });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || "Could not preview the roster.");
        renderRosterPreview(data.rows || []);
        if (panel) panel.classList.remove("hidden");
        updateRosterPreviewImportState(data);
    } catch (error) {
        if (panel) panel.classList.remove("hidden");
        if (status) {
            status.className = "text-sm min-h-5 text-rose-700";
            status.textContent = error.message;
        }
        const commit = document.getElementById("roster-commit-button");
        if (commit) commit.disabled = true;
    } finally {
        if (button) button.disabled = false;
    }
}

async function commitStudentRoster() {
    if (!rosterPreviewReady || !rosterPreviewFile) return;
    const status = document.getElementById("roster-import-status");
    const button = document.getElementById("roster-commit-button");
    if (button) button.disabled = true;
    if (status) status.textContent = "Importing roster rows and generating activation cards…";
    try {
        const body = new FormData();
        body.append("roster", rosterPreviewFile);
        body.append("decisions", JSON.stringify(rosterDecisionMap));
        body.append("confirm_new_accounts", document.getElementById("roster-new-confirm")?.checked ? "true" : "false");
        const response = await fetch("/admin/student-roster/import", { method: "POST", body });
        const data = await response.json();
        if (!response.ok || !data.success) {
            if (Array.isArray(data.rows)) renderRosterPreview(data.rows);
            throw new Error(data.message || "Roster import failed.");
        }
        rosterActivationCards = Array.isArray(data.activation_cards) ? data.activation_cards : [];
        renderActivationCards();
        document.getElementById("activation-cards-panel")?.classList.remove("hidden");
        if (status) {
            status.className = "text-sm min-h-5 text-emerald-700";
            status.textContent = `${data.imported_count} roster entries imported. Save or print the codes now.`;
        }
        rosterPreviewReady = false;
        rosterPreviewFile = null;
        if (document.getElementById("roster-new-confirm")) document.getElementById("roster-new-confirm").checked = false;
        await loadStudentRoster("pending", 1);
    } catch (error) {
        if (status) {
            status.className = "text-sm min-h-5 text-rose-700";
            status.textContent = error.message;
        }
    } finally {
        if (button) button.disabled = !rosterPreviewReady;
    }
}

function renderActivationCards() {
    const container = document.getElementById("activation-cards-list");
    if (!container) return;
    container.innerHTML = rosterActivationCards.map(card => `
        <article class="rounded-2xl border border-blue-100 bg-gradient-to-br from-white to-blue-50 p-4 break-inside-avoid">
            <div class="text-[10px] uppercase tracking-[0.18em] text-blue-600 font-bold">AICEE student activation</div>
            <h5 class="font-bold text-gray-900 mt-2">${adminEscape(card.name)}</h5>
            <p class="text-xs text-gray-600 mt-1">Student Number: <strong>${adminEscape(card.student_number)}</strong></p>
            <p class="text-xs text-gray-600">Grade ${adminEscape(card.grade_level)} · ${adminEscape(card.section)}</p>
            <div class="font-mono text-lg tracking-wider text-indigo-700 font-bold mt-3">${adminEscape(card.activation_code)}</div>
            <p class="text-[10px] text-gray-500 mt-2">One use · Give this card directly to the student</p>
        </article>`).join("");
}

function printActivationCards() {
    if (!rosterActivationCards.length) return;
    const assetBase = `${window.location.origin}/assets`;
    const cards = rosterActivationCards.map(card => `
        <article class="card">
            <header class="brand-row">
                <img class="logo school-logo" src="${assetBase}/school-logo.png" alt="School crest">
                <div class="brand-copy"><span class="eyebrow">STUDENT ONBOARDING</span><strong>ACTIVATE YOUR AICEE ACCOUNT</strong><span>Official school roster · AICEE</span></div>
                <img class="logo aicee-logo" src="${assetBase}/aicee-logo.png" alt="AICEE mascot">
            </header>
            <div class="divider"></div>
            <h2>${adminEscape(card.name)}</h2>
            <div class="student-details"><span>Student Number <strong>${adminEscape(card.student_number)}</strong></span><span>Grade ${adminEscape(card.grade_level)} · ${adminEscape(card.section)}</span></div>
            <div class="code-label">ONE-TIME ACTIVATION CODE</div>
            <div class="code">${adminEscape(card.activation_code)}</div>
            <p class="steps">Open AICEE → choose <strong>Activate with your student card</strong> → enter your Student Number and code.</p>
            <p class="note">One use only. Give this card directly to the named student and keep the code private.</p>
        </article>
    `).join("");
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
        showMessagePopup("Pop-up blocked", "Allow pop-ups for AICEE, then choose Print cards again.", "warning");
        return;
    }
    printWindow.opener = null;
    printWindow.document.open();
    printWindow.document.write(`<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>AICEE activation cards</title><style>
        *{box-sizing:border-box}body{font:13px Arial,sans-serif;color:#12304a;margin:0;background:#fff}.sheet{display:grid;grid-template-columns:1fr 1fr;gap:14px;padding:14px}
        .card{position:relative;overflow:hidden;border:1.5px dashed #38bdf8;border-radius:18px;padding:16px;break-inside:avoid;min-height:240px;background:linear-gradient(145deg,#f0f9ff 0%,#e0f2fe 58%,#dbeafe 100%);box-shadow:0 5px 18px #0f4c7a14}
        .card:before{content:"";position:absolute;width:130px;height:130px;border-radius:50%;right:-54px;top:-64px;background:#7dd3fc55}.brand-row{position:relative;z-index:1;display:flex;align-items:center;gap:9px}.logo{width:44px;height:44px;flex:none;border-radius:50%;border:1px solid #bfdbfe;background:#fff;padding:3px;object-fit:contain}.aicee-logo{object-fit:cover;object-position:center 50%;padding:0;background:#dbeafe}.brand-copy{display:flex;flex:1;min-width:0;flex-direction:column;gap:3px}.brand-copy strong{font-size:12px;letter-spacing:.035em;color:#0c4a6e}.brand-copy span:last-child{font-size:9px;color:#52718a}.eyebrow{font-size:8px;letter-spacing:.18em;font-weight:700;color:#0284c7}.divider{height:1px;background:#bae6fd;margin:12px 0 10px}.card h2{position:relative;margin:0 0 7px;font-size:19px;line-height:1.15;color:#0f2740}.student-details{display:flex;flex-wrap:wrap;gap:5px 14px;font-size:10px;color:#466178}.student-details span{display:block}.student-details strong{color:#12304a}.code-label{margin-top:12px;font-size:8px;letter-spacing:.17em;font-weight:700;color:#0369a1}.code{margin-top:5px;padding:9px 8px;border:1px solid #7dd3fc;border-radius:11px;background:#fff;font:700 17px ui-monospace,SFMono-Regular,Consolas,monospace;letter-spacing:2px;text-align:center;color:#075985}.steps{font-size:9px;line-height:1.45;color:#36566f;margin:9px 0 0}.note{font-size:8px;line-height:1.4;color:#52718a;margin:5px 0 0}
        @page{size:A4 portrait;margin:8mm}@media print{body{margin:0}.sheet{padding:0;gap:8mm}.card{box-shadow:none;min-height:70mm;-webkit-print-color-adjust:exact;print-color-adjust:exact}}
        @media screen{body{background:#eaf6ff}.sheet{max-width:1000px;margin:0 auto}}
    </style></head><body><main class="sheet">${cards}</main><script>window.onload=()=>window.print()<\/script></body></html>`);
    printWindow.document.close();
}

function clearActivationCards() {
    rosterActivationCards = [];
    document.getElementById("activation-cards-list").innerHTML = "";
    document.getElementById("activation-cards-panel")?.classList.add("hidden");
}

function renderStudentRosterRows(data) {
    const container = document.getElementById("roster-records-list");
    if (!container) return;
    const rows = Array.isArray(data.rows) ? data.rows : [];
    if (!rows.length) {
        container.innerHTML = `<p class="text-sm text-gray-500 p-4">No ${adminEscape(data.status)} roster records found.</p>`;
        return;
    }
    const cards = rows.map(row => {
        const pending = row.status === "pending";
        const matched = Boolean(row.matched_user_id);
        const matchControl = pending && !matched ? `
            <div class="flex flex-col sm:flex-row gap-2 mt-3">
                <select id="roster-match-${Number(row.id)}" class="aicee-input-shell px-3 py-2 text-xs grow"><option value="">Match an existing student account (optional)</option>${rosterUnmatchedAccounts.map(account => `<option value="${Number(account.id)}">${adminEscape(account.name)} · ${adminEscape(account.section_name || "No section")} · ${adminEscape(account.email || "no email")}</option>`).join("")}</select>
                <button type="button" onclick="matchRosterAccount(${Number(row.id)})" class="aicee-secondary-button text-xs justify-center">Match</button>
            </div>` : "";
        const controls = pending ? `
            <div class="flex flex-wrap gap-2 mt-3">
                <button type="button" onclick="rotateRosterActivationCode(${Number(row.id)})" class="aicee-secondary-button text-xs"><i class="fa-solid fa-arrows-rotate"></i> New code</button>
                ${row.school_email ? `<button type="button" onclick="sendRosterActivationLink(${Number(row.id)}, this)" class="aicee-secondary-button text-xs">Send school email link</button>` : ""}
                <button type="button" onclick="cancelRosterEntry(${Number(row.id)})" class="aicee-secondary-button text-xs text-rose-700">Cancel pending entry</button>
            </div>${matchControl}` : "";
        const accountState = row.account_status && row.account_status !== "active" ? ` · ${adminEscape(row.account_status)}` : "";
        return `<article class="rounded-2xl border border-gray-100 bg-white p-4 sm:p-5">
            <div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3"><div class="min-w-0"><h4 class="font-bold text-gray-900 break-words">${adminEscape(row.complete_name)}</h4><p class="text-xs text-gray-600 mt-1">${adminEscape(row.student_number)} · Grade ${adminEscape(row.grade_level)} · ${adminEscape(row.section_name || "Unknown section")}</p><p class="text-[11px] text-gray-400 mt-1">${adminEscape(row.school_email || "No school email")} ${matched ? "· matched to a legacy account" : ""}${accountState}</p></div><span class="rounded-full px-3 py-1 text-xs font-semibold ${pending ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800"}">${pending ? "Pending activation" : adminEscape(row.account_status || "Active")}</span></div>
            ${pending && row.activation_expires_at ? `<p class="text-[11px] text-gray-500 mt-2">Code expires: ${adminEscape(new Date(row.activation_expires_at).toLocaleDateString())} · failed tries: ${Number(row.activation_attempts) || 0}</p>` : ""}
            ${controls}
        </article>`;
    }).join("");
    const pages = Math.max(1, Math.ceil(Number(data.total || 0) / Number(data.limit || 50)));
    container.innerHTML = `${cards}<div class="flex items-center justify-between pt-2"><button type="button" onclick="loadStudentRoster('${adminEscape(data.status)}', ${Math.max(1, Number(data.page) - 1)})" class="aicee-secondary-button text-xs" ${Number(data.page) <= 1 ? "disabled" : ""}>Previous</button><span class="text-xs text-gray-500">Page ${Number(data.page)} of ${pages} · ${Number(data.total)} records</span><button type="button" onclick="loadStudentRoster('${adminEscape(data.status)}', ${Math.min(pages, Number(data.page) + 1)})" class="aicee-secondary-button text-xs" ${Number(data.page) >= pages ? "disabled" : ""}>Next</button></div>`;
}

async function loadStudentRoster(status = rosterCurrentStatus, page = 1) {
    if (currentRole !== "admin") return;
    rosterCurrentStatus = ["pending", "active", "archived"].includes(status) ? status : "pending";
    rosterCurrentPage = Math.max(1, Number(page) || 1);
    const list = document.getElementById("roster-records-list");
    const audit = document.getElementById("registration-audit-list");
    if (list) list.innerHTML = '<p class="text-sm text-gray-500 p-4">Loading roster records…</p>';
    try {
        const [summaryResponse, rowsResponse, auditResponse, unmatchedResponse] = await Promise.all([
            fetch("/admin/student-roster/summary"),
            fetch(`/admin/student-roster?status=${encodeURIComponent(rosterCurrentStatus)}&page=${rosterCurrentPage}&limit=50`),
            fetch("/admin/student-roster/audit?limit=30"),
            rosterCurrentStatus === "pending" ? fetch("/admin/student-roster/unmatched-accounts") : Promise.resolve(null)
        ]);
        const [summary, rows, logs, unmatched] = await Promise.all([
            summaryResponse.json(), rowsResponse.json(), auditResponse.json(), unmatchedResponse ? unmatchedResponse.json() : Promise.resolve({ accounts: [] })
        ]);
        if (!summaryResponse.ok || !summary.success || !rowsResponse.ok || !rows.success || !auditResponse.ok || !logs.success) throw new Error("Roster dashboard data could not be loaded.");
        document.getElementById("roster-pending-count").textContent = Number(summary.summary?.pending) || 0;
        document.getElementById("roster-active-count").textContent = Number(summary.summary?.active) || 0;
        document.getElementById("roster-archived-count").textContent = Number(summary.summary?.archived) || 0;
        rosterUnmatchedAccounts = Array.isArray(unmatched.accounts) ? unmatched.accounts : [];
        renderStudentRosterRows(rows);
        if (audit) audit.innerHTML = logs.logs?.length ? logs.logs.map(log => `<div class="flex flex-col sm:flex-row sm:justify-between gap-1 rounded-xl bg-slate-50 px-3 py-2 text-xs"><span><strong>${adminEscape(log.event_type.replaceAll("_", " "))}</strong>${log.student_number ? ` · ${adminEscape(log.student_number)}` : ""}${log.affected_name ? ` · ${adminEscape(log.affected_name)}` : ""}</span><span class="text-gray-500">${adminEscape(log.actor_name || "System")} · ${adminEscape(new Date(log.created_at).toLocaleString())}</span></div>`).join("") : '<p class="text-sm text-gray-500">No registration activity yet.</p>';
    } catch (error) {
        if (list) list.innerHTML = `<p class="rounded-2xl bg-rose-50 p-4 text-sm text-rose-700">${adminEscape(error.message)}</p>`;
        if (audit) audit.innerHTML = "";
    }
}

async function matchRosterAccount(rosterId) {
    const selected = document.getElementById(`roster-match-${Number(rosterId)}`)?.value;
    if (!selected) return showMessagePopup("Choose an account", "Select the matching legacy student only after confirming the official roster identity.", "warning");
    if (!(await showConfirmPopup({ title: "Match existing student", message: "The existing student account, grades, assessments, and history will be kept and linked to this roster row.", confirmText: "Match account", type: "warning" }))) return;
    try {
        const response = await fetch(`/admin/student-roster/${Number(rosterId)}/match`, {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ user_id: Number(selected) })
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || "Could not match account.");
        showMessagePopup("Account matched", data.message, "success");
        await loadStudentRoster("pending", rosterCurrentPage);
    } catch (error) {
        showMessagePopup("Could not match account", error.message, "error");
    }
}

async function sendRosterActivationLink(rosterId, button) {
    if (!window.confirm("Send a 30-minute activation link to the student's roster school email?")) return;
    button.disabled = true;
    try {
        const response = await fetch(`/admin/student-roster/${rosterId}/activation-link`, { method: "POST" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || "Could not send the link.");
        showMessagePopup("Activation link sent", data.message, "success");
    } catch (error) {
        showMessagePopup("Activation link unavailable", error.message, "error");
    } finally {
        button.disabled = false;
    }
}

async function rotateRosterActivationCode(rosterId) {
    if (!(await showConfirmPopup({ title: "Create a new code?", message: "This replaces the old activation code. The new code will be shown only once.", confirmText: "Create new code", type: "warning" }))) return;
    try {
        const response = await fetch(`/admin/student-roster/${Number(rosterId)}/activation-code`, { method: "POST" });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || "Could not create a code.");
        rosterActivationCards = [data.activation_card];
        renderActivationCards();
        document.getElementById("activation-cards-panel")?.classList.remove("hidden");
        document.getElementById("activation-cards-panel")?.scrollIntoView({ behavior: "smooth", block: "center" });
        await loadStudentRoster("pending", rosterCurrentPage);
    } catch (error) {
        showMessagePopup("Code update failed", error.message, "error");
    }
}

async function cancelRosterEntry(rosterId) {
    if (!(await showConfirmPopup({ title: "Cancel pending entry?", message: "This disables its activation code. It does not delete a student account or academic record.", confirmText: "Cancel entry", type: "danger" }))) return;
    try {
        const response = await fetch(`/admin/student-roster/${Number(rosterId)}/cancel`, { method: "POST" });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || "Could not cancel this entry.");
        await loadStudentRoster("pending", rosterCurrentPage);
    } catch (error) {
        showMessagePopup("Could not cancel entry", error.message, "error");
    }
}

async function loadAdminAccounts() {
    if (currentRole !== "admin") return [];

    try {
        const response = await fetch("/admin/accounts?status=all");
        const data = await response.json();
        if (!response.ok || !data.success) {
            throw new Error(data.message || "Failed to load accounts.");
        }

        adminAccountsCache = Array.isArray(data.accounts) ? data.accounts : [];
        renderAdminAccounts();
        populateAdminTeacherOptions();
        return adminAccountsCache;
    } catch (error) {
        console.error("Admin accounts error:", error);
        const list = document.getElementById("admin-accounts-list");
        if (list) {
            list.innerHTML = `<div class="rounded-2xl bg-red-50 text-red-700 p-5 text-sm">${adminEscape(error.message)}</div>`;
        }
        return [];
    }
}

const accountStatusLabels = {
    active: "Active",
    archived: "Archived",
    graduated: "Graduated",
    transferred: "Transferred",
    withdrawn: "Withdrawn"
};

function renderAdminAccounts() {
    const list = document.getElementById("admin-accounts-list");
    if (!list) return;

    const search = String(document.getElementById("admin-account-search")?.value || "").trim().toLowerCase();
    const roleFilter = String(document.getElementById("admin-account-role-filter")?.value || "all").toLowerCase();
    const showInactive = document.getElementById("admin-account-status-filter")?.value === "inactive";

    const accounts = adminAccountsCache.filter(account => {
        const role = String(account.role || "").toLowerCase();
        if (role === "admin") return false;
        if (((account.account_status || "active") !== "active") !== showInactive) return false;
        if (roleFilter !== "all" && role !== roleFilter) return false;

        if (!search) return true;
        const haystack = [account.name, account.username, account.email, account.section_name, role].join(" ").toLowerCase();
        return haystack.includes(search);
    });

    if (accounts.length === 0) {
        list.innerHTML = '<div class="text-sm text-gray-500 text-center py-12">No matching accounts.</div>';
        return;
    }

    list.innerHTML = accounts.map(account => {
        const isStudent = String(account.role).toLowerCase() === "student";
        const status = account.account_status || "active";
        const active = status === "active";
        const archivedAt = account.archived_at ? String(account.archived_at).slice(0, 10) : "";
        const diagnosticReady = Number(account.diagnostic_completed) === 1;
        return `
            <div class="rounded-2xl border border-gray-100 p-5 flex flex-col lg:flex-row lg:items-center gap-4 hover:border-blue-100 transition-colors">
                <div class="w-12 h-12 rounded-2xl ${isStudent ? "bg-blue-50 text-blue-600" : "bg-violet-50 text-violet-600"} flex items-center justify-center shrink-0">
                    <i class="fa-solid ${isStudent ? "fa-user-graduate" : "fa-chalkboard-user"}"></i>
                </div>
                <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-2">
                        <h3 class="font-semibold text-gray-900 truncate">${adminEscape(account.name)}</h3>
                        <span class="px-2.5 py-1 rounded-full text-[11px] font-bold ${isStudent ? "bg-blue-50 text-blue-700" : "bg-violet-50 text-violet-700"}">${adminEscape(account.role)}</span>
                        ${isStudent ? `<span class="px-2.5 py-1 rounded-full text-[11px] font-bold ${diagnosticReady ? "bg-emerald-50 text-emerald-700" : "bg-gray-100 text-gray-500"}">${diagnosticReady ? "AI profile ready" : "Diagnostic pending"}</span>` : ""}
                    </div>
                    <p class="text-sm text-gray-500 mt-1 break-all">${adminEscape(account.email)}</p>
                    ${account.username ? `<p class="text-sm text-gray-500 break-all">Username: ${adminEscape(account.username)}</p>` : ""}
                    <p class="text-xs text-gray-400 mt-2">${isStudent ? `Section: ${adminEscape(account.section_name || "Unassigned")}` : "Teacher account"}</p>
                    ${active ? "" : `<p class="text-sm text-gray-600 mt-2">${adminEscape([accountStatusLabels[status], archivedAt, account.archived_by_name].filter(Boolean).join(" · "))}</p>`}
                </div>
                <div class="flex flex-wrap gap-2">
                    ${active ? `
                    <button type="button" onclick="openAdminAccountModal(${Number(account.id)})" class="px-4 py-2 rounded-xl bg-gray-100 hover:bg-gray-200 text-sm font-semibold"><i class="fa-regular fa-pen-to-square mr-1"></i>Edit</button>
                    <button type="button" onclick="openAdminResetModal(${Number(account.id)})" class="px-4 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-700 text-sm font-semibold"><i class="fa-solid fa-key mr-1"></i>Reset Password</button>` :
                    (isStudent ? `<button type="button" onclick="openAdminStudentHistory(${Number(account.id)})" class="px-4 py-2 rounded-xl bg-gray-100 text-sm font-semibold">View History</button>` : "")}
                    <button type="button" onclick="openAdminAccountStatus(${Number(account.id)})" class="px-4 py-2 rounded-xl bg-gray-100 hover:bg-gray-200 text-sm font-semibold">${active ? "Change Status" : "Restore"}</button>
                </div>
            </div>`;
    }).join("");
}

function openAdminAccountStatus(accountId) {
    const account = adminAccountsCache.find(item => Number(item.id) === accountId);
    if (!account) return;

    const active = (account.account_status || "active") === "active";
    const statuses = !active ? ["active"] : account.role === "student"
        ? ["archived", "graduated", "transferred", "withdrawn"]
        : ["archived"];
    const dialog = document.getElementById("admin-account-status-dialog");
    dialog.dataset.accountId = String(accountId);
    document.getElementById("admin-account-status-title").textContent = `${active ? "Change status for" : "Restore"} ${account.name}`;
    const help = document.getElementById("admin-account-status-help");
    help.textContent = active
        ? "This signs the account out and removes it from active lists. Grades, assessments, and existing section links stay in place."
        : "This restores sign-in and active list access using the account's existing section links.";
    if (active && account.role === "teacher") {
        help.textContent += " Review assigned sections and pending grading before archiving.";
    }
    document.getElementById("admin-account-status-message").textContent = "";
    const select = document.getElementById("admin-account-next-status");
    select.replaceChildren(new Option("Select a status", ""), ...statuses.map(status => new Option(accountStatusLabels[status], status)));
    dialog.showModal();
}

async function submitAdminAccountStatus(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const dialog = form.closest("dialog");
    const message = document.getElementById("admin-account-status-message");
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    message.textContent = "";
    try {
        const response = await fetch(`/admin/accounts/${Number(dialog.dataset.accountId)}/status`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status: document.getElementById("admin-account-next-status").value })
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || "Failed to update account status.");
        dialog.close();
        await Promise.all([loadAdminAccounts(), loadAdminSections(), loadAdminOverview()]);
    } catch (error) {
        message.textContent = error.message;
    } finally {
        button.disabled = false;
    }
}

async function openAdminStudentHistory(accountId) {
    const dialog = document.getElementById("admin-account-history-dialog");
    const title = document.getElementById("admin-account-history-title");
    const content = document.getElementById("admin-account-history-content");
    content.textContent = "Loading student history…";
    title.textContent = "Student history";
    dialog.dataset.accountId = String(accountId);
    dialog.showModal();
    try {
        const response = await fetch(`/admin/accounts/${accountId}/history`);
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || "Failed to load student history.");
        if (!dialog.open || dialog.dataset.accountId !== String(accountId)) return;
        title.textContent = `Student history for ${data.student.name}`;
        const assessmentLine = row => [
            String(row.taken_at || "").slice(0, 10),
            row.subject || "Assessment",
            row.score == null ? null : `${row.score}/${row.total_questions}`
        ].filter(Boolean).join(" · ");
        const groups = [
            ["Official grades", data.officialGrades, row => [row.school_year, row.semester, row.section_name, row.subject_name, row.grading_period, row.grade].filter(value => value != null && value !== "").join(" · ")],
            ["Module grades", data.moduleGrades, row => `${row.title || "Module"} · ${row.grade ?? "Ungraded"}`],
            ["Assessment attempts", data.attempts, assessmentLine],
            ["Latest stored assessment results", data.latestResults, assessmentLine]
        ];
        content.innerHTML = groups.map(([label, rows, describe]) => `
            <section><h4 class="font-semibold mb-2">${label}</h4>
            <ul class="space-y-1 text-sm text-gray-700">${rows.length
                ? rows.map(row => `<li>${adminEscape(describe(row))}</li>`).join("")
                : "<li>No records found.</li>"}</ul></section>`).join("");
    } catch (error) {
        if (dialog.open && dialog.dataset.accountId === String(accountId)) content.textContent = error.message;
    }
}

async function loadAdminSections() {
    if (currentRole !== "admin") return [];

    try {
        const response = await fetch("/admin/sections");
        const data = await response.json();
        if (!response.ok || !data.success) {
            throw new Error(data.message || "Failed to load sections.");
        }

        adminSectionsCache = Array.isArray(data.sections) ? data.sections : [];
        populateAdminSectionOptions();
        renderAdminSections();
        return adminSectionsCache;
    } catch (error) {
        console.error("Admin sections error:", error);
        const list = document.getElementById("admin-sections-list");
        if (list) list.innerHTML = `<div class="aicee-panel p-6 text-red-700">${adminEscape(error.message)}</div>`;
        return [];
    }
}

function populateAdminSectionOptions() {
    const select = document.getElementById("admin-account-section");
    if (!select) return;

    const current = select.value;
    select.innerHTML = '<option value="">Select section</option>' + adminSectionsCache.map(section =>
        `<option value="${Number(section.id)}">${adminEscape(section.section_name)}</option>`
    ).join("");
    if ([...select.options].some(option => option.value === current)) select.value = current;
}

function populateAdminTeacherOptions() {
    const select = document.getElementById("admin-section-teacher");
    if (!select) return;

    const current = select.value;
    const teachers = adminAccountsCache.filter(account =>
        String(account.role).toLowerCase() === "teacher" && (account.account_status || "active") === "active"
    );
    select.innerHTML = '<option value="">Select teacher</option>' + teachers.map(teacher =>
        `<option value="${Number(teacher.id)}">${adminEscape(teacher.name)} — ${adminEscape(teacher.email)}</option>`
    ).join("");
    if ([...select.options].some(option => option.value === current)) select.value = current;
}

function renderAdminSections() {
    const list = document.getElementById("admin-sections-list");
    if (!list) return;

    if (adminSectionsCache.length === 0) {
        list.innerHTML = '<div class="aicee-panel p-6 text-gray-500">No sections created yet.</div>';
        return;
    }

    list.innerHTML = adminSectionsCache.map(section => `
        <article class="aicee-panel p-6">
            <div class="flex items-start justify-between gap-4">
                <div class="w-12 h-12 bg-emerald-50 text-emerald-600 rounded-2xl flex items-center justify-center text-xl"><i class="fa-solid fa-users-rectangle"></i></div>
                <button type="button" onclick="openAdminSectionModal(${Number(section.id)})" class="w-10 h-10 rounded-xl hover:bg-gray-100 text-gray-500"><i class="fa-regular fa-pen-to-square"></i></button>
            </div>
            <h3 class="text-xl font-bold mt-5">${adminEscape(section.section_name)}</h3>
            <p class="text-sm text-gray-500 mt-2"><i class="fa-solid fa-chalkboard-user mr-2"></i>${adminEscape(section.teacher_name || "No teacher assigned")}</p>
            <div class="mt-5 pt-4 border-t border-gray-100 flex items-center justify-between text-sm"><span class="text-gray-500">Students</span><strong>${Number(section.student_count) || 0}</strong></div>
        </article>`).join("");
}

function syncAdminAccountSectionField() {
    const role = document.getElementById("admin-account-role")?.value;
    const wrap = document.getElementById("admin-account-section-wrap");
    const section = document.getElementById("admin-account-section");
    const show = role === "student";
    if (wrap) wrap.classList.toggle("hidden", !show);
    if (section) section.required = show;
}

function openAdminAccountModal(accountId = null) {
    const modal = document.getElementById("admin-account-modal");
    const form = document.getElementById("admin-account-form");
    if (!modal || !form) return;

    form.reset();
    populateAdminSectionOptions();

    const account = accountId ? adminAccountsCache.find(item => Number(item.id) === Number(accountId)) : null;
    document.getElementById("admin-account-id").value = account ? account.id : "";
    document.getElementById("admin-account-modal-title").textContent = account ? "Edit Account" : "Create Account";
    document.getElementById("admin-account-name").value = account?.name || "";
    document.getElementById("admin-account-email").value = account?.email || "";
    document.getElementById("admin-account-username").value = account?.username || "";
    document.getElementById("admin-account-role").value = account?.role || "student";
    document.getElementById("admin-account-role").disabled = Boolean(account);
    document.getElementById("admin-account-section").value = account?.section_id || "";
    document.getElementById("admin-account-password").required = !account;
    document.getElementById("admin-account-password-wrap").classList.toggle("hidden", Boolean(account));
    document.getElementById("admin-account-form-status").textContent = "";
    syncAdminAccountSectionField();
    modal.classList.remove("hidden");
}

function closeAdminAccountModal() {
    document.getElementById("admin-account-modal")?.classList.add("hidden");
}

async function submitAdminAccount(event) {
    event.preventDefault();

    const id = Number(document.getElementById("admin-account-id").value) || null;
    const roleEl = document.getElementById("admin-account-role");
    const body = {
        name: document.getElementById("admin-account-name").value.trim(),
        email: document.getElementById("admin-account-email").value.trim(),
        username: document.getElementById("admin-account-username").value.trim() || undefined,
        role: roleEl.value,
        section_id: roleEl.value === "student" ? Number(document.getElementById("admin-account-section").value) : null
    };
    if (!id) body.temporary_password = document.getElementById("admin-account-password").value;

    const status = document.getElementById("admin-account-form-status");
    const button = document.getElementById("admin-account-save");

    try {
        button.disabled = true;
        status.className = "text-sm min-h-[20px] text-blue-600";
        status.textContent = id ? "Saving changes..." : "Creating account...";

        const response = await fetch(id ? `/admin/accounts/${id}` : "/admin/accounts", {
            method: id ? "PUT" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || "Unable to save account.");

        status.className = "text-sm min-h-[20px] text-emerald-600";
        status.textContent = data.message || "Account saved.";
        await Promise.all([loadAdminAccounts(), loadAdminOverview()]);
        setTimeout(closeAdminAccountModal, 500);
    } catch (error) {
        status.className = "text-sm min-h-[20px] text-red-600";
        status.textContent = error.message;
    } finally {
        button.disabled = false;
    }
}

function openAdminResetModal(accountId) {
    const account = adminAccountsCache.find(item => Number(item.id) === Number(accountId));
    if (!account) return;
    document.getElementById("admin-reset-account-id").value = account.id;
    document.getElementById("admin-reset-account-label").textContent = `Set a temporary password for ${account.name}. Their existing sessions will be invalidated.`;
    document.getElementById("admin-reset-password").value = "";
    document.getElementById("admin-reset-status").textContent = "";
    document.getElementById("admin-reset-modal")?.classList.remove("hidden");
}

function closeAdminResetModal() {
    document.getElementById("admin-reset-modal")?.classList.add("hidden");
}

async function submitAdminPasswordReset(event) {
    event.preventDefault();
    const id = Number(document.getElementById("admin-reset-account-id").value);
    const newPassword = document.getElementById("admin-reset-password").value;
    const status = document.getElementById("admin-reset-status");

    try {
        status.className = "text-sm min-h-[20px] text-blue-600";
        status.textContent = "Resetting password...";
        const response = await fetch(`/admin/accounts/${id}/reset-password`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ new_password: newPassword })
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || "Password reset failed.");
        status.className = "text-sm min-h-[20px] text-emerald-600";
        status.textContent = data.message || "Password reset.";
        setTimeout(closeAdminResetModal, 650);
    } catch (error) {
        status.className = "text-sm min-h-[20px] text-red-600";
        status.textContent = error.message;
    }
}

function openAdminSectionModal(sectionId = null) {
    const section = sectionId ? adminSectionsCache.find(item => Number(item.id) === Number(sectionId)) : null;
    populateAdminTeacherOptions();
    document.getElementById("admin-section-id").value = section?.id || "";
    document.getElementById("admin-section-modal-title").textContent = section ? "Edit Section" : "Create Section";
    document.getElementById("admin-section-name").value = section?.section_name || "";
    document.getElementById("admin-section-teacher").value = section?.teacher_id || "";
    document.getElementById("admin-section-status").textContent = "";
    document.getElementById("admin-section-modal")?.classList.remove("hidden");
}

function closeAdminSectionModal() {
    document.getElementById("admin-section-modal")?.classList.add("hidden");
}

async function submitAdminSection(event) {
    event.preventDefault();
    const id = Number(document.getElementById("admin-section-id").value) || null;
    const body = {
        section_name: document.getElementById("admin-section-name").value.trim(),
        teacher_id: Number(document.getElementById("admin-section-teacher").value)
    };
    const status = document.getElementById("admin-section-status");

    try {
        status.className = "text-sm min-h-[20px] text-blue-600";
        status.textContent = "Saving section...";
        const response = await fetch(id ? `/admin/sections/${id}` : "/admin/sections", {
            method: id ? "PUT" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || "Unable to save section.");
        status.className = "text-sm min-h-[20px] text-emerald-600";
        status.textContent = data.message || "Section saved.";
        await Promise.all([loadAdminSections(), loadAdminOverview()]);
        setTimeout(closeAdminSectionModal, 500);
    } catch (error) {
        status.className = "text-sm min-h-[20px] text-red-600";
        status.textContent = error.message;
    }
}


window.onload = async function () {

    initializeAiceeExperience();
    initializeAiceeVoiceControls();
    try {
        const response = await fetch("/auth/config");
        if (response.ok) {
            const config = await response.json();
            const meta = document.querySelector('meta[name="aicee-google-client-id"]');
            if (meta) meta.content = config.googleClientId || "";
        }
    } catch (error) {
        console.warn("Could not load sign-in configuration.", error.name);
    }
    initializeGoogleIdentity();
    await handleOnboardingLink();

    const diagnosticForm =
        document.getElementById(
            "diagnostic-form"
        );

    if (diagnosticForm) {

        diagnosticForm.addEventListener(
            "submit",
            submitDiagnosticQuiz
        );

    }

    const savedUser =
        localStorage.getItem("user");

    const savedToken =
        localStorage.getItem(AICEE_TOKEN_KEY);

    if (savedUser && savedToken) {

        try {

            currentUser =
                JSON.parse(savedUser);


            currentUser.role =
                String(
                    currentUser.role || "student"
                )
                    .trim()
                    .toLowerCase();

            currentUser.student_number = currentUser.student_number || "";
            currentUser.grade_level = currentUser.grade_level || "";
            currentUser.email_verified = Boolean(currentUser.email_verified);
            currentUser.google_linked = Boolean(currentUser.google_linked);
            currentUser.password_login_enabled = currentUser.password_login_enabled !== false;

                    if (
    Number(
        currentUser.must_change_password
    ) === 1
) {

    document
        .getElementById("login-page")
        .classList.add("hidden");

    document
        .getElementById("main-app")
        .classList.add("hidden");

    openFirstLoginPasswordModal();

    return;
}

            localStorage.setItem(
                "user",
                JSON.stringify(currentUser)
            );

            document
                .getElementById("login-page")
                .classList.add("hidden");

            document
                .getElementById("main-app")
                .classList.remove("hidden");

            createSidebar(currentUser.role);

            switchRole(currentUser.role);

            populateProfile();

            await loadDashboard();


            initCharts();

            await checkDiagnosticQuiz();

            if (window.location.pathname === "/ai-assistant") {
                await openAIAssistant(true);
            }

        } catch (error) {

            console.error(
                "Saved user error:",
                error
            );

            localStorage.removeItem("user");

        }

    } else if (savedUser || savedToken) {
        clearAiceeSession();
    activationGoogleCredential = "";
    placeGoogleButton("google-auth-home-slot", "login");
    }

    console.log(
        "%cEduVision AI Prototype Ready 🚀",
        "color:#2563eb; font-size:13px; font-family:monospace"
    );

};
function populateStudentDashboardStats(stats) {

    const overallGrade =
        document.getElementById(
            "overall-grade"
        );

    const modulesCompleted =
        document.getElementById(
            "modules-completed"
        );

    const pendingTasks =
        document.getElementById(
            "pending-tasks"
        );

    const attendanceRate =
        document.getElementById(
            "attendance-rate"
        );

    const reportOverallGrade =
        document.getElementById(
            "report-overall-grade"
        );

    const reportModulesCompleted =
        document.getElementById(
            "report-modules-completed"
        );

    const reportStatus =
        document.getElementById(
            "report-status"
        );

    const grade =
        stats?.overall_grade;

    const completed =
        Number(
            stats?.completed_modules
        ) || 0;

    const total =
        Number(
            stats?.total_modules
        ) || 0;


    // Dashboard cards
    if (overallGrade) {

        overallGrade.textContent =
            grade !== null &&
            grade !== undefined
                ? grade
                : "—";

    }

    if (modulesCompleted) {

        modulesCompleted.textContent =
            `${completed} / ${total}`;

    }

    if (pendingTasks) {

        pendingTasks.textContent =
            stats?.pending_tasks !== null &&
            stats?.pending_tasks !== undefined
                ? stats.pending_tasks
                : "—";

    }

    if (attendanceRate) {

        attendanceRate.textContent =
            stats?.attendance !== null &&
            stats?.attendance !== undefined
                ? `${stats.attendance}%`
                : "—";

    }


    // Grades page summary
    if (reportOverallGrade) {

        reportOverallGrade.textContent =
            grade !== null &&
            grade !== undefined
                ? grade
                : "—";

    }

    if (reportModulesCompleted) {

        reportModulesCompleted.textContent =
            `${completed} / ${total}`;

    }

    if (reportStatus) {

        if (
            grade === null ||
            grade === undefined
        ) {

            reportStatus.textContent =
                "No Grades";

            reportStatus.className =
                "text-4xl font-bold text-gray-500 mt-1";

        } else if (Number(grade) >= 75) {

            reportStatus.textContent =
                "Passing";

            reportStatus.className =
                "text-4xl font-bold text-emerald-600 mt-1";

        } else {

            reportStatus.textContent =
                "Needs Support";

            reportStatus.className =
                "text-4xl font-bold text-amber-600 mt-1";

        }

    }

}



function getPrototypeLearningSignals() {
    const diagnostic=(Array.isArray(latestDiagnosticResults)?latestDiagnosticResults:[])
        .map(item=>({subject:String(item.subject||""),score:Number(item.percentage)||0,source:"diagnostic"}))
        .filter(item=>item.subject);
    const sorted=[...diagnostic].sort((a,b)=>b.score-a.score);
    return {strongest:sorted[0]||null,needsFocus:sorted[sorted.length-1]||null,usingDiagnostic:diagnostic.length>0};
}

function renderLearningBridgeDashboard() {
    if(currentRole!=="student") return;
    const firstName=String(currentUser.name||"Student").trim().split(/\s+/)[0]||"Student";
    const signals=getPrototypeLearningSignals();
    const hasDiagnostic=latestDiagnosticResults.length>0;
    const set=(id,value)=>{const el=document.getElementById(id); if(el) el.textContent=value;};
    set("learning-welcome-name",firstName);
    set("learning-strongest-area",signals.strongest?`${signals.strongest.subject} (${signals.strongest.score}%)`:"Take your diagnostic");
    set("learning-needs-focus",signals.needsFocus?`${signals.needsFocus.subject} (${signals.needsFocus.score}%)`:"Not enough data yet");
    set("learning-profile-status",hasDiagnostic?"Profile personalized":"Ready to personalize");
    set("learning-personalization-label",hasDiagnostic?"Active":"Getting started");
    set("learning-personalization-copy",hasDiagnostic?"AIcee uses your latest diagnostics, progress history, learning bio, and relevant study conversations.":"Complete your first diagnostic assessment to build your learning profile.");
    const insight=document.getElementById("learning-insight-text");
    if(insight){
        if(signals.strongest&&signals.needsFocus&&signals.strongest.subject!==signals.needsFocus.subject) insight.textContent=`${signals.strongest.subject} is currently one of your stronger areas, while ${signals.needsFocus.subject} may benefit from more focused review. Recurring diagnostics help AIcee measure how your profile changes over time.`;
        else if(signals.strongest) insight.textContent="Your latest diagnostic profile is ready. Continue studying with AIcee, then use the next diagnostic to measure your progress.";
        else insight.textContent="Complete your first diagnostic assessment so AIcee can identify your current strengths and areas that may need more support.";
    }
    const next=document.getElementById("diagnostic-next-date");
    if(next){
        if(diagnosticStatus.can_take) next.textContent="Available now";
        else if(diagnosticStatus.next_available_at) next.textContent=new Date(diagnosticStatus.next_available_at).toLocaleDateString(undefined,{month:"short",day:"numeric",year:"numeric"});
        else next.textContent="Not scheduled";
    }
}

function buildAIceePrototypeContext() {
    return JSON.stringify({profile:{name:currentUser.name||"Student",section:currentUser.section_name||"Not specified",learningBio:currentUser.bio||""},diagnostics:latestDiagnosticResults});
}


async function loadDiagnosticProfileData(){
    if(currentRole!=="student"||!currentUser.id) return;
    try{
        const [sr,hr]=await Promise.all([
            fetch(`/diagnostic-status/${currentUser.id}`).catch(() => ({ ok: false })),
            fetch(`/diagnostic-history/${currentUser.id}`).catch(() => ({ ok: false }))
        ]);
        let s = { success: false }, h = { success: false };
        if (sr.ok && sr.headers?.get("content-type")?.includes("application/json")) {
            s = await sr.json();
        }
        if (hr.ok && hr.headers?.get("content-type")?.includes("application/json")) {
            h = await hr.json();
        }
        if(s.success) diagnosticStatus={has_completed:Boolean(s.has_completed),can_take:Boolean(s.can_take),last_taken_at:s.last_taken_at||null,next_available_at:s.next_available_at||null};
        if(h.success) diagnosticHistory=Array.isArray(h.attempts)?h.attempts:[];
        updateDiagnosticActionButton(); renderDiagnosticHistory(); renderLearningBridgeDashboard();
    }catch(e){console.error("Diagnostic profile load error:",e);}
}
function updateDiagnosticActionButton(){
    const b=document.getElementById("diagnostic-action"); if(!b) return; b.classList.remove("hidden");
    if(diagnosticStatus.can_take){b.disabled=false;b.innerHTML=`<i class="fa-solid fa-brain mr-2"></i>${diagnosticStatus.has_completed?"Take Weekly Diagnostic":"Take Diagnostic Assessment"}`;b.classList.remove("opacity-50","cursor-not-allowed");}
    else{b.disabled=true;b.innerHTML=`<i class="fa-solid fa-clock mr-2"></i>Next Diagnostic Soon`;b.classList.add("opacity-50","cursor-not-allowed");}
}
function renderDiagnosticHistory(){
    const c=document.getElementById("diagnostic-history"); if(!c) return;
    if(!diagnosticHistory.length){c.innerHTML=`<div class="text-sm text-gray-500 text-center py-5">Your recurring diagnostic history will appear here after your first assessment.</div>`;return;}
    c.innerHTML=diagnosticHistory.slice(0,6).map((a,i)=>{const scores=Array.isArray(a.results)?a.results:[];const avg=scores.length?Math.round(scores.reduce((s,x)=>s+Number(x.percentage||0),0)/scores.length):0;return `<div class="flex items-center justify-between gap-4 p-4 rounded-2xl bg-gray-50 border border-gray-100"><div><div class="text-sm font-semibold text-gray-800">${i===0?"Latest Diagnostic":`Previous Assessment ${i}`}</div><div class="text-xs text-gray-500 mt-1">${new Date(a.taken_at).toLocaleDateString()}</div></div><div class="text-right"><div class="text-xl font-bold text-blue-600">${avg}%</div><div class="text-xs text-gray-400">Overall</div></div></div>`;}).join("");
}

function populateDiagnosticResults(results) {

    const summary = document.getElementById(
        "diagnostic-summary"
    );

    const container = document.getElementById(
        "diagnostic-subjects"
    );

    const actionButton = document.getElementById(
        "diagnostic-action"
    );

    if (!summary || !container) return;

    const diagnosticResults =
        Array.isArray(results)
            ? results
            : [];

    latestDiagnosticResults = diagnosticResults.map(item => ({ ...item }));

    if (diagnosticResults.length === 0) {

        summary.innerHTML = `
            Complete the diagnostic quiz so AIcee can identify
            your strengths and subjects where you may need more support.
        `;

        container.innerHTML = "";

        if (actionButton) {
            actionButton.classList.remove("hidden");
        }

        renderLearningBridgeDashboard();
        return;

    }

    const sortedResults = [...diagnosticResults]
        .map(result => ({
            ...result,
            percentage:
                Number(result.percentage) || 0
        }))
        .sort(
            (a, b) =>
                b.percentage - a.percentage
        );

    const strongest = sortedResults[0];

    const needsSupport =
        sortedResults[sortedResults.length - 1];

    summary.innerHTML = `
        <p>
            Your strongest area is
            <span class="font-semibold text-emerald-600">
                ${strongest.subject}
            </span>
            with ${strongest.percentage}%.
        </p>

        ${
            sortedResults.length > 1
                ? `
                    <p class="mt-2">
                        You may need more support in
                        <span class="font-semibold text-amber-600">
                            ${needsSupport.subject}
                        </span>.
                    </p>
                `
                : ""
        }
    `;

    container.innerHTML = sortedResults
        .map(result => `

            <div>

                <div class="flex justify-between text-xs mb-2">

                    <span class="font-medium text-gray-700">
                        ${result.subject}
                    </span>

                    <span class="font-semibold">
                        ${result.percentage}%
                    </span>

                </div>

                <div class="h-2 bg-gray-100 rounded-full overflow-hidden">

                    <div
                        class="h-2 bg-blue-600 rounded-full"
                        style="width: ${result.percentage}%">
                    </div>

                </div>

            </div>

        `)
        .join("");

    updateDiagnosticActionButton();
    renderLearningBridgeDashboard();
}

async function loadDashboard() {

    try {

        const response = await fetch(
            `/dashboard/${currentUser.id}`
        );

        const data = await response.json();

        if (!response.ok || data.success === false) {
            throw new Error(
                data.message ||
                "Dashboard failed to load."
            );
        }


        sampleModules = (data.modules || []).map(
            module => ({

                id: module.id,
                title: module.title,
                description:
                    module.description || "",
                type: "PDF",
                progress:
                    Number(module.progress) || 0,
                icon: "📘",
                file: module.file,
                subjectId: module.subject_id,
                subjectName: module.subject_name,

                assignedSections:
                    module.assigned_sections || "",

                completedAt:
                    module.completed_at || null

            })
        );


        recentGrades = (data.grades || []).map(
            grade => [

                grade.title,

                "Grade",

                `${grade.grade}%`,

                "Latest"

            ]
        );


        fullGradesList = (data.grades || []).map(
    grade => {

        const score =
            Number(grade.grade) || 0;

        return {
            subject:
                grade.title,

            code:
                "—",

            score:
                `${score}%`,

            grade:
                getLetterGrade(score),

            status:
                score >= 75
                    ? "Passed"
                    : "Needs Improvement",

            instructor:
                grade.teacher_name ||
                "No assigned teacher"
        };

    }
);

        populateStudentDashboardStats(
            data.stats || {}
        );

        populateDiagnosticResults(
            data.diagnostic_results || []
        );

        populateModules();
        populateRecentGrades();
        populateFullGrades();

        if (currentRole === "student") {
            // Modules, assignments, deadlines, and raw grades are intentionally
            // not loaded as student-facing LMS widgets in the leader-aligned prototype.
            // The existing backend features remain untouched for compatibility.
            renderLearningBridgeDashboard();
        }

        console.log(
            "Dashboard data:",
            data
        );

    } catch (error) {

        console.error(
            "Dashboard error:",
            error
        );

    }

}

/* =========================================
   AIcee Arena — separate debate experience
========================================= */
let arenaTopics = [];
let activeArenaDebateId = null;
let activeArenaData = null;
let arenaOwnerId = null;

function arenaEscape(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[char]));
}

async function arenaRequest(url, options = {}) {
    const response = await fetch(url, {
        ...options,
        cache: "no-store",
        headers: { ...(options.body instanceof FormData ? {} : { "Content-Type": "application/json" }), ...(options.headers || {}) }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.success === false) throw new Error(data.message || "Arena request failed.");
    return data;
}

let arenaPendingAttachments = [];

function handleArenaAttachmentSelection(input) {
    const status = document.getElementById("arena-attachment-status");
    const selected = Array.from(input?.files || []);
    const remaining = Math.max(0, 4 - arenaPendingAttachments.length);
    for (const file of selected.slice(0, remaining)) {
        if (file.size > 10 * 1024 * 1024) {
            if (status) status.textContent = `${file.name} is over the 10 MB limit.`;
            continue;
        }
        if (arenaPendingAttachments.some(item => item.file.name === file.name && item.file.size === file.size)) continue;
        const isImage = /^image\/(png|jpeg|webp)$/i.test(file.type);
        arenaPendingAttachments.push({ file, previewUrl: isImage ? URL.createObjectURL(file) : "" });
    }
    if (selected.length > remaining && status) status.textContent = "You can attach up to 4 files for one debate round.";
    if (input) input.value = "";
    renderArenaAttachmentPreview();
}

function renderArenaAttachmentPreview() {
    const container = document.getElementById("arena-attachments-preview");
    if (!container) return;
    container.replaceChildren();
    container.classList.toggle("hidden", arenaPendingAttachments.length === 0);
    arenaPendingAttachments.forEach((item, index) => {
        const card = document.createElement("div"); card.className = "flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-2 py-1.5 max-w-full";
        if (item.previewUrl) { const image = document.createElement("img"); image.src = item.previewUrl; image.alt = ""; image.className = "w-9 h-9 object-cover rounded-lg"; card.append(image); }
        else { const icon = document.createElement("i"); icon.className = "fa-solid fa-file-lines text-blue-500 px-1"; card.append(icon); }
        const name = document.createElement("span"); name.className = "text-xs truncate max-w-[180px]"; name.textContent = item.file.name; card.append(name);
        const remove = document.createElement("button"); remove.type = "button"; remove.className = "text-gray-500 hover:text-rose-600 px-1"; remove.setAttribute("aria-label", `Remove ${item.file.name}`); remove.textContent = "×"; remove.addEventListener("click", () => removeArenaAttachment(index)); card.append(remove);
        container.append(card);
    });
}

function removeArenaAttachment(index) {
    const [removed] = arenaPendingAttachments.splice(index, 1);
    if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
    renderArenaAttachmentPreview();
}

async function loadArenaHome() {
    if (currentRole !== "student" || !currentUser.id) return;
    const nextOwnerId = Number(currentUser.id);
    if (arenaOwnerId !== nextOwnerId) {
        arenaOwnerId = nextOwnerId;
        activeArenaDebateId = null;
        activeArenaData = null;
        const transcript = document.getElementById("arena-transcript");
        if (transcript) transcript.replaceChildren();
        const panel = document.getElementById("arena-debate-panel");
        if (panel) panel.classList.add("hidden");
    }
    try {
        const data = await arenaRequest("/api/arena/home");
        arenaTopics = Array.isArray(data.topics) ? data.topics : [];
        const stats = data.stats || {};
        const setText = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = value; };
        setText("arena-stat-points", Number(stats.points || 0).toLocaleString());
        setText("arena-stat-tier", stats.tier?.name || "Novice");
        setText("arena-stat-debates", Number(stats.debates || 0).toLocaleString());
        setText("arena-stat-wins", Number(stats.completed || 0).toLocaleString());
        setText("arena-stat-streak", `${Number(stats.streak || 0)} day${Number(stats.streak || 0) === 1 ? "" : "s"}`);
        setText("arena-dashboard-points", `${Number(stats.points || 0).toLocaleString()} pts`);
        setText("arena-dashboard-tier", `${stats.tier?.name || "Novice"} · Your ideas belong here`);
        renderArenaTopics(data.topics || [], data.daily_challenge);
        renderArenaLeaderboard(data.leaderboard || []);
        renderArenaRecent(data.recent || []);
        renderArenaFeed(data.community || []);
    } catch (error) {
        console.error("Load AIcee Arena:", error);
        const cards = document.getElementById("arena-topic-cards");
        if (cards) cards.innerHTML = `<p class="text-sm text-amber-700">Arena is not ready yet. The administrator may need to apply its additive database migration first.</p>`;
        const feed = document.getElementById("arena-community-feed");
        if (feed) feed.textContent = "Arena community data is temporarily unavailable.";
    }
}

function renderArenaTopics(topics, dailyChallenge) {
    const select = document.getElementById("arena-topic-select");
    const cards = document.getElementById("arena-topic-cards");
    const dailyBadge = document.getElementById("arena-daily-badge");
    const mode = document.getElementById("arena-mode-select");
    const daily = dailyChallenge || topics.find(topic => topic.is_daily) || null;
    if (select) {
        select.innerHTML = topics.length
            ? topics.map(topic => `<option value="${Number(topic.id)}" ${daily && Number(daily.id) === Number(topic.id) ? "selected" : ""}>${arenaEscape(topic.title)} · ${arenaEscape(topic.category)}${topic.is_daily ? " · Daily" : ""}</option>`).join("")
            : `<option value="">No active debate topics</option>`;
    }
    if (dailyBadge) dailyBadge.classList.toggle("hidden", !daily);
    if (mode) {
        const dailyOption = mode.querySelector('option[value="daily"]');
        if (dailyOption) dailyOption.disabled = !daily;
        if (daily) mode.value = "daily";
        else if (mode.value === "daily") mode.value = "standard";
    }
    if (cards) {
        cards.innerHTML = topics.length ? topics.slice(0, 6).map(topic => `
            <button type="button" class="arena-topic-card ${topic.is_daily ? "is-daily" : ""}" onclick="chooseArenaTopic(${Number(topic.id)}, ${topic.is_daily ? "true" : "false"})">
                <span>${arenaEscape(topic.category)}${topic.is_daily ? " · DAILY" : ""}</span><strong>${arenaEscape(topic.title)}</strong><i class="fa-solid fa-arrow-up-right-from-square"></i>
            </button>`).join("") : `<p class="text-sm text-gray-500">No active topics have been added yet.</p>`;
    }
}

function chooseArenaTopic(topicId, isDaily = false) {
    const select = document.getElementById("arena-topic-select");
    const mode = document.getElementById("arena-mode-select");
    if (select) select.value = String(topicId);
    if (mode) mode.value = isDaily ? "daily" : "standard";
    document.getElementById("arena-start-card")?.scrollIntoView({ behavior: "smooth", block: "center" });
}

function renderArenaLeaderboard(rows) {
    const el = document.getElementById("arena-leaderboard");
    if (!el) return;
    el.innerHTML = rows.length ? rows.map(row => `
        <div class="arena-rank-row ${row.is_you ? "is-you" : ""}"><span class="arena-rank-number">${Number(row.rank)}</span><span class="arena-rank-name">${arenaEscape(row.name)}<small>${arenaEscape(row.tier)}</small></span><strong>${Number(row.points).toLocaleString()} pts</strong></div>`).join("")
        : `<p class="text-sm text-gray-500">No completed Arena debates yet. Be the first to earn points.</p>`;
}

function renderArenaRecent(rows) {
    const el = document.getElementById("arena-recent-list");
    if (!el) return;
    el.innerHTML = rows.length ? rows.map(row => `
        <button type="button" onclick="openArenaDebate(${Number(row.id)})" class="arena-recent-row"><span><strong>${arenaEscape(row.topic)}</strong><small>${arenaEscape(row.mode)} · ${arenaEscape(row.status)} · ${new Date(row.created_at).toLocaleDateString()}</small></span><span>${row.status === "completed" ? `${Number(row.score_total)} / 100` : "Continue"} <i class="fa-solid fa-chevron-right"></i></span></button>`).join("")
        : `<p class="text-sm text-gray-500">No debates yet. Start with a beginner topic.</p>`;
}

function renderArenaFeed(posts) {
    const renderInto = el => {
        if (!el) return;
        el.innerHTML = posts.length ? posts.map(post => `
            <article class="arena-feed-card"><div class="flex justify-between gap-3"><div><span class="arena-feed-name">${arenaEscape(post.display_name || "Arena student")}</span><span class="arena-feed-meta"> shared a debate · ${new Date(post.created_at).toLocaleDateString()}</span></div><span class="arena-score-pill">${Number(post.score_total)} / 100</span></div><h4>${arenaEscape(post.topic)}</h4><p>${arenaEscape(post.selected_highlight || "Practiced thoughtful disagreement and completed an Arena debate.")}</p><div class="flex items-center justify-between gap-3 mt-4"><span class="arena-feed-meta">${arenaEscape(post.student_position)} · ${Number(post.points_awarded)} points</span><div class="flex gap-2"><button type="button" class="arena-quiet-button" onclick="reactToArenaPost(${Number(post.id)})"><i class="fa-regular fa-heart"></i> ${Number(post.reactions || 0)}</button><button type="button" class="arena-quiet-button" onclick="reportArenaPost(${Number(post.id)})" aria-label="Report showcase"><i class="fa-regular fa-flag"></i></button></div></div></article>`).join("")
            : `<p class="text-sm text-gray-500">No student achievements have been approved for sharing yet.</p>`;
    };
    renderInto(document.getElementById("arena-community-feed"));
}

async function loadArenaCommunity() {
    try {
        const data = await arenaRequest("/api/arena/community");
        renderArenaFeed(data.posts || []);
    } catch (error) { showMessagePopup("Community unavailable", error.message, "error"); }
}

async function startArenaDebate(event) {
    event.preventDefault();
    const status = document.getElementById("arena-start-status");
    const button = document.getElementById("arena-start-button");
    const topicId = Number(document.getElementById("arena-topic-select")?.value);
    const mode = document.getElementById("arena-mode-select")?.value;
    const difficulty = document.getElementById("arena-difficulty-select")?.value;
    const position = document.querySelector('input[name="arena-position"]:checked')?.value;
    if (status) status.textContent = "Setting up your debate…";
    if (button) button.disabled = true;
    try {
        const data = await arenaRequest("/api/arena/debates", { method: "POST", body: JSON.stringify({ topic_id: topicId, mode, difficulty, position }) });
        activeArenaDebateId = data.debate_id;
        await openArenaDebate(activeArenaDebateId);
        document.getElementById("arena-debate-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (error) {
        if (status) status.textContent = error.message;
    } finally { if (button) button.disabled = false; }
}

async function openArenaDebate(debateId) {
    const panel = document.getElementById("arena-debate-panel");
    try {
        const data = await arenaRequest(`/api/arena/debates/${Number(debateId)}`);
        activeArenaDebateId = Number(debateId);
        activeArenaData = data;
        if (!panel) return;
        panel.classList.remove("hidden");
        const debate = data.debate;
        document.getElementById("arena-debate-title").textContent = debate.topic;
        document.getElementById("arena-debate-context").textContent = debate.prompt;
        document.getElementById("arena-debate-position").textContent = `You are ${debate.student_position}`;
        const completedStudentTurns = data.turns.filter(turn => turn.speaker === "student").length;
        const phases = ["Opening argument", "Rebuttal", "Final argument"];
        const phaseLabel = document.getElementById("arena-debate-phase");
        if (phaseLabel) phaseLabel.textContent = debate.status === "completed" ? "DEBATE COMPLETE · EVALUATION READY" : `ROUND ${Math.min(completedStudentTurns + 1, 3)} · ${(phases[completedStudentTurns] || "Evaluation").toUpperCase()}`;
        const transcript = document.getElementById("arena-transcript");
        if (transcript) transcript.innerHTML = data.turns.map(turn => `<article class="arena-message ${turn.speaker === "student" ? "is-student" : "is-aicee"}"><span>${turn.speaker === "student" ? "YOU" : "AIcee"} · ${arenaEscape(turn.phase)}</span><p>${arenaEscape(turn.content)}</p></article>`).join("") || `<p class="arena-empty-transcript">Your debate will appear here. Start with your main claim and a reason.</p>`;
        const form = document.getElementById("arena-turn-form");
        const evaluation = document.getElementById("arena-evaluation");
        if (debate.status === "completed") {
            form?.classList.add("hidden");
            renderArenaEvaluation(debate.evaluation, Number(debate.points_awarded));
        } else if (completedStudentTurns >= 3) {
            form?.classList.add("hidden");
            if (evaluation) {
                evaluation.classList.remove("hidden");
                evaluation.innerHTML = `<div class="arena-finish-card"><p>Your three rounds are saved. Ready for your feedback?</p><button type="button" class="aicee-primary-button" onclick="finishArenaDebate()"><i class="fa-solid fa-wand-magic-sparkles"></i> Evaluate my debate</button></div>`;
            }
        } else {
            form?.classList.remove("hidden");
            if (evaluation) { evaluation.classList.add("hidden"); evaluation.innerHTML = ""; }
            const label = document.getElementById("arena-turn-label");
            const input = document.getElementById("arena-turn-input");
            if (label) label.textContent = `Your ${phases[completedStudentTurns] || "argument"}`;
            if (input) { input.value = ""; input.placeholder = completedStudentTurns === 0 ? "Share your main claim, then explain why you think it is true…" : completedStudentTurns === 1 ? "Respond to AIcee’s counterargument. Add evidence or a useful example…" : "Make one final point that best supports your position…"; }
        }
    } catch (error) { showMessagePopup("Could not open debate", error.message, "error"); }
}

async function submitArenaTurn(event) {
    event.preventDefault();
    if (!activeArenaDebateId) return;
    const button = document.getElementById("arena-turn-button");
    const status = document.getElementById("arena-turn-status");
    const attachmentStatus = document.getElementById("arena-attachment-status");
    const content = document.getElementById("arena-turn-input")?.value || "";
    const files = arenaPendingAttachments.map(item => item.file);
    if (button) button.disabled = true;
    if (status) status.textContent = "AIcee is considering your argument…";
    if (attachmentStatus && files.length) attachmentStatus.textContent = `Checking ${files.length} evidence file${files.length === 1 ? "" : "s"}…`;
    try {
        let body;
        if (files.length) {
            body = new FormData();
            body.append("content", content);
            files.forEach(file => body.append("attachments", file, file.name));
        } else {
            body = JSON.stringify({ content });
        }
        const turnResult = await arenaRequest(`/api/arena/debates/${activeArenaDebateId}/turns`, { method: "POST", body });
        arenaPendingAttachments.forEach(item => { if (item.previewUrl) URL.revokeObjectURL(item.previewUrl); });
        arenaPendingAttachments = [];
        renderArenaAttachmentPreview();
        const input = document.getElementById("arena-turn-input");
        if (input) input.value = "";
        if (attachmentStatus) attachmentStatus.textContent = "Files are only used for this round and are not stored.";
        await openArenaDebate(activeArenaDebateId);
        if (turnResult?.aicee?.content) speakAIceeText(turnResult.aicee.content);
    } catch (error) {
        if (status) status.textContent = error.message;
        if (attachmentStatus && files.length) attachmentStatus.textContent = "Your files are still attached. Fix the issue above and try again.";
    }
    finally { if (button) button.disabled = false; }
}

async function finishArenaDebate() {
    const evaluationEl = document.getElementById("arena-evaluation");
    if (evaluationEl) { evaluationEl.classList.remove("hidden"); evaluationEl.innerHTML = `<p class="text-sm text-gray-500">AIcee is reviewing your reasoning…</p>`; }
    try {
        const data = await arenaRequest(`/api/arena/debates/${activeArenaDebateId}/finish`, { method: "POST", body: "{}" });
        renderArenaEvaluation(data.evaluation, Number(data.points));
        await loadArenaHome();
    } catch (error) {
        if (evaluationEl) evaluationEl.innerHTML = `<div class="arena-error-card"><p>${arenaEscape(error.message)}</p><button class="arena-quiet-button mt-3" onclick="finishArenaDebate()">Try evaluation again</button></div>`;
    }
}

function renderArenaEvaluation(evaluation, points) {
    const el = document.getElementById("arena-evaluation");
    if (!el || !evaluation) return;
    const labels = { clarity: ["Argument clarity", 25], evidence: ["Evidence & support", 25], reasoning: ["Logical reasoning", 25], rebuttal: ["Rebuttal quality", 15], respect: ["Respectful communication", 10] };
    const strengths = Array.isArray(evaluation.strengths) ? evaluation.strengths : [];
    const improvements = Array.isArray(evaluation.improvements) ? evaluation.improvements : [];
    el.classList.remove("hidden");
    el.innerHTML = `<section class="arena-evaluation-card"><div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"><div><p class="aicee-kicker">Your debate reflection</p><h3 class="text-3xl font-black mt-1">${Number(evaluation.score) || 0}<span>/100</span></h3></div><div class="arena-points-earned"><i class="fa-solid fa-star"></i> +${Number(points) || 0} Arena points</div></div><p class="mt-4 text-sm text-slate-600">${arenaEscape(evaluation.summary || "You completed a debate and practiced supporting your position.")}</p><div class="arena-rubric mt-5">${Object.entries(labels).map(([key, [label, max]]) => { const score = Number(evaluation.criteria?.[key]) || 0; return `<div class="arena-rubric-row"><div><span>${label}</span><strong>${score} / ${max}</strong></div><div class="arena-rubric-track"><span style="width:${Math.min(100, score / max * 100)}%"></span></div></div>`; }).join("")}</div><div class="grid sm:grid-cols-2 gap-4 mt-5"><div><h4 class="font-bold text-sm">What worked</h4><ul class="arena-feedback-list">${strengths.length ? strengths.map(item => `<li>${arenaEscape(item)}</li>`).join("") : "<li>You completed all rounds and stayed engaged.</li>"}</ul></div><div><h4 class="font-bold text-sm">Try next time</h4><ul class="arena-feedback-list">${improvements.length ? improvements.map(item => `<li>${arenaEscape(item)}</li>`).join("") : "<li>Keep adding evidence and clear examples.</li>"}</ul></div></div><div class="arena-share-box mt-5"><label class="arena-label" for="arena-highlight-input">Share a selected highlight? (optional)</label><input id="arena-highlight-input" maxlength="500" class="aicee-input-shell w-full px-4" placeholder="Write a short line you choose to share — never your full private chat"><button type="button" class="arena-quiet-button mt-3" onclick="shareArenaDebate()"><i class="fa-solid fa-share-nodes"></i> Submit for community review</button></div></section>`;
}

async function shareArenaDebate() {
    const highlight = document.getElementById("arena-highlight-input")?.value || "";
    try {
        const data = await arenaRequest(`/api/arena/debates/${activeArenaDebateId}/showcase`, { method: "POST", body: JSON.stringify({ highlight }) });
        showMessagePopup("Sent for review", data.message, "success");
    } catch (error) { showMessagePopup("Could not share", error.message, "error"); }
}

async function reactToArenaPost(postId) {
    try { await arenaRequest(`/api/arena/community/${Number(postId)}/react`, { method: "POST", body: "{}" }); await loadArenaCommunity(); }
    catch (error) { showMessagePopup("Could not react", error.message, "error"); }
}

async function reportArenaPost(postId) {
    const reason = window.prompt("Report reason: bullying, personal_information, harmful_content, or other", "other");
    if (!reason) return;
    const allowed = ["bullying", "personal_information", "harmful_content", "other"];
    const normalized = reason.trim().toLowerCase().replace(/\s+/g, "_");
    if (!allowed.includes(normalized)) return showMessagePopup("Choose a listed reason", "Use bullying, personal_information, harmful_content, or other.", "warning");
    try { const data = await arenaRequest(`/api/arena/community/${Number(postId)}/report`, { method: "POST", body: JSON.stringify({ reason: normalized }) }); showMessagePopup("Report submitted", data.message, "success"); }
    catch (error) { showMessagePopup("Could not report", error.message, "error"); }
}

async function loadContentSafetyAdmin() {
    if (currentRole !== "admin") return;
    const status = document.getElementById("safety-status");
    const list = document.getElementById("content-safety-events");
    if (status) status.textContent = "Loading…";
    try {
        const response = await fetch("/api/content-safety/overview");
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || "Could not load content-safety records.");
        const summary = data.summary || {};
        const set = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = Number(value || 0).toLocaleString(); };
        set("safety-total", summary.total); set("safety-blocked", summary.blocked); set("safety-inputs", summary.input_checks); set("safety-outputs", summary.output_checks);
        if (status) status.textContent = `${(data.events || []).length} recent events`;
        if (!list) return;
        list.replaceChildren();
        const events = Array.isArray(data.events) ? data.events : [];
        if (!events.length) {
            const empty = document.createElement("p"); empty.className = "text-sm text-gray-500"; empty.textContent = "No flagged or unavailable moderation events."; list.append(empty); return;
        }
        for (const item of events) {
            const card = document.createElement("article"); card.className = "rounded-2xl border border-slate-200 bg-slate-50 p-4";
            const header = document.createElement("div"); header.className = "flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2";
            const heading = document.createElement("strong"); heading.className = "text-sm"; heading.textContent = `${String(item.action || "event").toUpperCase()} · ${item.source || "platform"}`;
            const meta = document.createElement("span"); meta.className = "text-xs text-gray-500";
            const timestamp = item.created_at ? new Date(item.created_at).toLocaleString() : "Time unavailable";
            meta.textContent = `${item.direction || "input"} · ${timestamp}`;
            header.append(heading, meta); card.append(header);
            let categories = [];
            try { categories = Array.isArray(item.categories_json) ? item.categories_json : JSON.parse(item.categories_json || "[]"); } catch { categories = []; }
            const category = document.createElement("p"); category.className = "text-xs text-rose-700 mt-2"; category.textContent = `Category: ${categories.join(", ") || "Safety service unavailable"}`; card.append(category);
            const excerpt = document.createElement("p"); excerpt.className = "text-sm text-gray-700 mt-2 whitespace-pre-wrap break-words";
            excerpt.textContent = item.content_excerpt || "Private content was not retained."; card.append(excerpt);
            const footer = document.createElement("div"); footer.className = "flex items-center justify-between gap-3 mt-3";
            const review = document.createElement("span"); review.className = "text-xs text-gray-500"; review.textContent = `Review: ${String(item.review_status || "needs_review").replaceAll("_", " ")}`; footer.append(review);
            if (item.review_status === "needs_review") {
                const actions = document.createElement("div"); actions.className = "flex gap-2";
                for (const [action, label] of [["reviewed", "Mark reviewed"], ["dismissed", "Dismiss"]]) {
                    const button = document.createElement("button"); button.type = "button"; button.className = "aicee-secondary-button text-xs"; button.textContent = label;
                    button.addEventListener("click", () => reviewContentSafetyEvent(item.id, action)); actions.append(button);
                }
                footer.append(actions);
            }
            card.append(footer); list.append(card);
        }
    } catch (error) {
        if (status) status.textContent = error.message;
        if (list) { list.replaceChildren(); const message = document.createElement("p"); message.className = "text-sm text-amber-700"; message.textContent = error.message; list.append(message); }
    }
}

async function reviewContentSafetyEvent(id, status) {
    try {
        const response = await fetch(`/api/content-safety/events/${Number(id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || "Could not update this review.");
        await loadContentSafetyAdmin();
    } catch (error) { showMessagePopup("Review not saved", error.message, "error"); }
}

async function loadArenaAdmin() {
    if (currentRole !== "admin") return;
    try {
        const [overview, topics, moderation] = await Promise.all([
            arenaRequest("/api/arena/admin/overview"), arenaRequest("/api/arena/admin/topics"), arenaRequest("/api/arena/admin/moderation")
        ]);
        const stats = overview.stats || {};
        const set = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = Number(value || 0).toLocaleString(); };
        set("arena-admin-debates", stats.debates); set("arena-admin-students", stats.students); set("arena-admin-points", stats.points); set("arena-admin-queue", Number(stats.pending_showcases) + Number(stats.open_reports));
        renderArenaAdminTopics(topics.topics || []);
        renderArenaModeration(moderation);
    } catch (error) {
        console.error("Arena admin load:", error);
        const list = document.getElementById("arena-admin-topics");
        if (list) list.innerHTML = `<p class="text-amber-700">Arena admin data could not load. Confirm migration 002 is installed.</p>`;
    }
}

function renderArenaAdminTopics(topics) {
    const el = document.getElementById("arena-admin-topics"); if (!el) return;
    if (!topics.length) { el.innerHTML = `<p class="text-sm text-gray-500">No debate topics yet.</p>`; return; }
    el.innerHTML = topics.map(topic => `<article class="arena-admin-topic"><div><strong>${arenaEscape(topic.title)}</strong><p>${arenaEscape(topic.category)} · ${topic.is_active ? "Active" : "Paused"}${topic.challenge_date ? ` · Daily: ${arenaEscape(String(topic.challenge_date).slice(0, 10))}` : ""}</p></div><div class="flex gap-2 flex-wrap"><button class="arena-quiet-button" onclick="setArenaDaily(${Number(topic.id)})">Set as today</button><button class="arena-quiet-button" onclick="toggleArenaTopic(${Number(topic.id)}, ${topic.is_active ? "false" : "true"})">${topic.is_active ? "Pause" : "Activate"}</button></div></article>`).join("");
}

async function createArenaAdminTopic(event) {
    event.preventDefault();
    const status = document.getElementById("arena-admin-topic-status");
    try {
        await arenaRequest("/api/arena/admin/topics", { method: "POST", body: JSON.stringify({ title: document.getElementById("arena-admin-topic-title").value, category: document.getElementById("arena-admin-topic-category").value, prompt: document.getElementById("arena-admin-topic-prompt").value }) });
        document.getElementById("arena-admin-topic-form")?.reset();
        if (status) status.textContent = "Topic added.";
        await loadArenaAdmin();
    } catch (error) { if (status) status.textContent = error.message; }
}

async function setArenaDaily(topicId) {
    const date = new Date().toISOString().slice(0, 10);
    try { await arenaRequest(`/api/arena/admin/topics/${Number(topicId)}`, { method: "PATCH", body: JSON.stringify({ challenge_date: date }) }); await loadArenaAdmin(); }
    catch (error) { showMessagePopup("Could not set challenge", error.message, "error"); }
}

async function toggleArenaTopic(topicId, isActive) {
    try { await arenaRequest(`/api/arena/admin/topics/${Number(topicId)}`, { method: "PATCH", body: JSON.stringify({ is_active: isActive }) }); await loadArenaAdmin(); }
    catch (error) { showMessagePopup("Could not update topic", error.message, "error"); }
}

function renderArenaModeration(data) {
    const el = document.getElementById("arena-admin-moderation"); if (!el) return;
    const showcases = data.showcases || [];
    const reports = data.reports || [];
    const rows = [
        ...showcases.map(item => `<article class="arena-admin-topic"><div><strong>Showcase · ${arenaEscape(item.topic)}</strong><p>${arenaEscape(item.student_name)} · ${Number(item.score_total)}/100${item.selected_highlight ? ` · “${arenaEscape(item.selected_highlight)}”` : ""}</p></div><div class="flex gap-2"><button class="arena-quiet-button" onclick="moderateArenaShowcase(${Number(item.id)}, 'visible')">Approve</button><button class="arena-quiet-button" onclick="moderateArenaShowcase(${Number(item.id)}, 'rejected')">Reject</button></div></article>`),
        ...reports.map(item => `<article class="arena-admin-topic"><div><strong>Report · ${arenaEscape(item.reason)} · ${arenaEscape(item.topic)}</strong><p>${arenaEscape(item.student_name)} · ${arenaEscape(item.details || item.selected_highlight || "No extra details")}</p></div><div class="flex gap-2"><button class="arena-quiet-button" onclick="reviewArenaReport(${Number(item.id)}, 'reviewed')">Hide & review</button><button class="arena-quiet-button" onclick="reviewArenaReport(${Number(item.id)}, 'dismissed')">Dismiss</button></div></article>`)
    ];
    el.innerHTML = rows.length ? rows.join("") : `<p class="text-sm text-gray-500">Nothing is waiting for moderation.</p>`;
}

async function moderateArenaShowcase(id, status) {
    try { await arenaRequest(`/api/arena/admin/showcases/${Number(id)}`, { method: "PATCH", body: JSON.stringify({ status }) }); await loadArenaAdmin(); }
    catch (error) { showMessagePopup("Moderation failed", error.message, "error"); }
}

async function reviewArenaReport(id, status) {
    try { await arenaRequest(`/api/arena/admin/reports/${Number(id)}`, { method: "PATCH", body: JSON.stringify({ status }) }); await loadArenaAdmin(); }
    catch (error) { showMessagePopup("Report review failed", error.message, "error"); }
}

async function loadTeacherArenaSummary() {
    if (currentRole !== "teacher" || !currentUser.id) return;
    const set = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = value; };
    try {
        const data = await arenaRequest("/api/arena/teacher/overview");
        const summary = data.summary || {};
        set("teacher-arena-students", Number(summary.students || 0).toLocaleString());
        set("teacher-arena-debates", Number(summary.debates || 0).toLocaleString());
        set("teacher-arena-completed", Number(summary.completed || 0).toLocaleString());
        set("teacher-arena-average", summary.average_score == null ? "—" : `${Number(summary.average_score)} / 100`);
        const patterns = document.getElementById("teacher-arena-patterns");
        if (patterns) {
            const rows = data.topic_patterns || [];
            patterns.innerHTML = rows.length ? `<p class="text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-2">Most-used debate categories · completed activity only</p>${rows.map(row => `<div class="arena-admin-topic"><div><strong>${arenaEscape(row.category)}</strong><p>${Number(row.debates)} completed debate${Number(row.debates) === 1 ? "" : "s"}</p></div><span class="arena-score-pill">Average ${row.average_score == null ? "—" : `${Number(row.average_score)} / 100`}</span></div>`).join("")}`
                : `<p class="text-sm text-gray-500">No completed Arena debates in your assigned sections yet. This panel will show actual topic patterns after students participate.</p>`;
        }
    } catch (error) {
        console.error("Teacher Arena summary:", error);
        set("teacher-arena-students", "—"); set("teacher-arena-debates", "—"); set("teacher-arena-completed", "—"); set("teacher-arena-average", "—");
        const patterns = document.getElementById("teacher-arena-patterns");
        if (patterns) patterns.textContent = "Arena activity could not load.";
    }
}


/* =========================================
   OFFICIAL GRADEBOOK
========================================= */

let officialGradebookStudents = [];
let officialGradebookDataTable = null;

function setGradebookMessage(message, type = "info") {

    const element =
        document.getElementById(
            "gradebook-message"
        );

    if (!element) return;

    const styles = {
        info: "bg-blue-50 text-blue-700",
        success: "bg-emerald-50 text-emerald-700",
        error: "bg-red-50 text-red-700",
        warning: "bg-amber-50 text-amber-700"
    };

    element.className =
        `flex-1 rounded-2xl px-4 py-3 text-sm ${
            styles[type] || styles.info
        }`;

    element.textContent = message;
    element.classList.remove("hidden");
}

function destroyOfficialGradebookDataTable() {

    if (officialGradebookDataTable) {
        officialGradebookDataTable.destroy();
        officialGradebookDataTable = null;
    }
}

function initializeOfficialGradebookDataTable() {

    const table =
        document.getElementById(
            "official-gradebook-table"
        );

    if (
        !table ||
        typeof DataTable === "undefined"
    ) {
        return;
    }

    destroyOfficialGradebookDataTable();

    officialGradebookDataTable =
        new DataTable(
            table,
            {
                pageLength: 10,

                lengthMenu: [
                    5,
                    10,
                    25,
                    50
                ],

                order: [
                    [0, "asc"]
                ],

                columnDefs: [
                    {
                        targets: 3,
                        orderable: false,
                        searchable: false
                    }
                ],

                language: {
                    lengthMenu:
                        "Show _MENU_ students",

                    info:
                        "Showing _START_ to _END_ of _TOTAL_ students",

                    infoEmpty:
                        "No students available",

                    emptyTable:
                        "No students found",

                    zeroRecords:
                        "No matching students found"
                }
            }
        );
}

async function loadGradebookSections() {

    const select =
        document.getElementById(
            "gradebook-section"
        );

    if (!select) return;

    const previousValue = select.value;

    select.innerHTML = `
        <option value="">
            Loading sections...
        </option>
    `;

    select.disabled = true;

    try {

        const response = await fetch(
            `/sections?teacher_id=${currentUser.id}`
        );

        const sections =
            await response.json();

        if (
            !response.ok ||
            !Array.isArray(sections)
        ) {
            throw new Error(
                sections.message ||
                "Failed to load sections."
            );
        }

        select.innerHTML = `
            <option value="">
                Select section
            </option>
        `;

        sections.forEach(section => {

            const option =
                document.createElement(
                    "option"
                );

            option.value = section.id;
            option.textContent =
                section.section_name;

            select.appendChild(option);
        });

        if (
            previousValue &&
            sections.some(
                section =>
                    String(section.id) ===
                    String(previousValue)
            )
        ) {
            select.value = previousValue;
        }

        if (sections.length === 0) {
            setGradebookMessage(
                "No sections are assigned to this teacher.",
                "warning"
            );
        }

    } catch (error) {

        console.error(
            "Load gradebook sections error:",
            error
        );

        select.innerHTML = `
            <option value="">
                Failed to load sections
            </option>
        `;

        setGradebookMessage(
            error.message ||
            "Failed to load sections.",
            "error"
        );

    } finally {

        select.disabled = false;
    }
}

function getOfficialGradebookFilters() {

    return {
        section_id:
            document.getElementById(
                "gradebook-section"
            )?.value || "",

        subject_name:
            document.getElementById(
                "gradebook-subject"
            )?.value.trim() || "",

        grading_period:
            document.getElementById(
                "gradebook-period"
            )?.value || "",

        school_year:
            document.getElementById(
                "gradebook-school-year"
            )?.value.trim() ||
            "2026-2027",

        semester:
            document.getElementById(
                "gradebook-semester"
            )?.value ||
            "1st Semester"
    };
}

async function loadOfficialGradebook() {

    if (currentRole !== "teacher") {
        return;
    }

    const filters =
        getOfficialGradebookFilters();

    if (
        !filters.section_id ||
        !filters.subject_name ||
        !filters.grading_period
    ) {
        setGradebookMessage(
            "Select a section, enter the subject, and choose a grading period.",
            "warning"
        );

        return;
    }

    const tbody =
        document.getElementById(
            "official-gradebook-tbody"
        );

    const saveButton =
        document.getElementById(
            "gradebook-save-button"
        );

    destroyOfficialGradebookDataTable();

    if (saveButton) {
        saveButton.classList.add("hidden");
        saveButton.classList.remove("flex");
    }

    if (tbody) {
        tbody.innerHTML = `
            <tr>
                <td
                    colspan="4"
                    class="px-6 py-12 text-center text-gray-500"
                >
                    Loading students...
                </td>
            </tr>
        `;
    }

    setGradebookMessage(
        "Loading official gradebook...",
        "info"
    );

    try {

        const params =
            new URLSearchParams({
                section_id:
                    filters.section_id,

                subject_name:
                    filters.subject_name,

                grading_period:
                    filters.grading_period,

                school_year:
                    filters.school_year,

                semester:
                    filters.semester
            });

        const response = await fetch(
            `/teacher/${currentUser.id}/official-gradebook?${params.toString()}`
        );

        const data =
            await response.json();

        if (
            !response.ok ||
            !data.success
        ) {
            throw new Error(
                data.message ||
                "Failed to load gradebook."
            );
        }

        officialGradebookStudents =
            (data.students || []).map(
                student => ({
                    ...student,

                    grade:
                        student.grade === null ||
                        student.grade === undefined
                            ? ""
                            : String(student.grade)
                })
            );

        renderOfficialGradebookStudents();

        if (officialGradebookStudents.length > 0) {

            if (saveButton) {
                saveButton.classList.remove(
                    "hidden"
                );

                saveButton.classList.add(
                    "flex"
                );
            }

            setGradebookMessage(
                `${officialGradebookStudents.length} student(s) loaded. Enter grades from 0 to 100.`,
                "success"
            );

        } else {

            setGradebookMessage(
                "No student accounts were found in the selected section.",
                "warning"
            );
        }

    } catch (error) {

        console.error(
            "Load official gradebook error:",
            error
        );

        officialGradebookStudents = [];

        if (tbody) {
            tbody.innerHTML = `
                <tr>
                    <td
                        colspan="4"
                        class="px-6 py-12 text-center text-red-600"
                    >
                        ${escapeHTML(
                            error.message ||
                            "Failed to load gradebook."
                        )}
                    </td>
                </tr>
            `;
        }

        setGradebookMessage(
            error.message ||
            "Failed to load gradebook.",
            "error"
        );
    }
}

function renderOfficialGradebookStudents() {

    const tbody =
        document.getElementById(
            "official-gradebook-tbody"
        );

    if (!tbody) return;

    destroyOfficialGradebookDataTable();
    tbody.innerHTML = "";

    if (
        !Array.isArray(
            officialGradebookStudents
        ) ||
        officialGradebookStudents.length === 0
    ) {
        tbody.innerHTML = `
            <tr>
                <td
                    colspan="4"
                    class="px-6 py-12 text-center text-gray-500"
                >
                    No students found.
                </td>
            </tr>
        `;

        return;
    }

    officialGradebookStudents.forEach(
        student => {

            const row =
                document.createElement(
                    "tr"
                );

            row.className =
                "hover:bg-gray-50 transition-colors";

            const numericGrade =
                Number(student.grade);

            const gradeValue =
                student.grade !== "" &&
                Number.isFinite(numericGrade)
                    ? numericGrade
                    : "";

            row.innerHTML = `
                <td class="px-6 py-4">
                    <div class="font-semibold text-gray-900">
                        ${escapeHTML(
                            student.student_name
                        )}
                    </div>

                    <div class="text-xs text-gray-400 mt-1">
                        ID ${student.student_id}
                    </div>
                </td>

                <td class="px-6 py-4 text-sm text-gray-600">
                    ${escapeHTML(
                        student.email ||
                        "No email"
                    )}
                </td>

                <td class="px-6 py-4 text-sm text-gray-600">
                    ${escapeHTML(
                        student.section_name ||
                        "No section"
                    )}
                </td>

                <td class="px-6 py-4">
                    <div class="flex justify-center">
                        <input
                            type="number"
                            min="0"
                            max="100"
                            step="0.01"
                            value="${gradeValue}"
                            oninput="updateOfficialGradeValue(${student.student_id}, this.value)"
                            class="w-28 px-4 py-2.5 text-center bg-gray-50 border border-gray-200 rounded-xl focus:outline-none focus:border-blue-500"
                            placeholder="—"
                        >
                    </div>
                </td>
            `;

            tbody.appendChild(row);
        }
    );

    initializeOfficialGradebookDataTable();
}

function updateOfficialGradeValue(
    studentId,
    value
) {

    const student =
        officialGradebookStudents.find(
            item =>
                Number(item.student_id) ===
                Number(studentId)
        );

    if (!student) return;

    student.grade = value;
}

async function saveOfficialGrades() {

    if (currentRole !== "teacher") {
        return;
    }

    const filters =
        getOfficialGradebookFilters();

    const saveButton =
        document.getElementById(
            "gradebook-save-button"
        );

    const grades =
        officialGradebookStudents
            .filter(
                student =>
                    String(
                        student.grade
                    ).trim() !== ""
            )
            .map(
                student => ({
                    student_id:
                        Number(
                            student.student_id
                        ),

                    grade:
                        Number(
                            student.grade
                        )
                })
            );

    if (grades.length === 0) {
        setGradebookMessage(
            "Enter at least one official grade before saving.",
            "warning"
        );

        return;
    }

    const invalidGrade =
        grades.find(
            item =>
                !Number.isFinite(
                    item.grade
                ) ||
                item.grade < 0 ||
                item.grade > 100
        );

    if (invalidGrade) {
        setGradebookMessage(
            "Every grade must be a number from 0 to 100.",
            "error"
        );

        return;
    }

    if (saveButton) {
        saveButton.disabled = true;
        saveButton.innerHTML = `
            <i class="fa-solid fa-spinner fa-spin"></i>
            Saving...
        `;
    }

    setGradebookMessage(
        "Saving official grades...",
        "info"
    );

    try {

        const response = await fetch(
            "/official-grades/bulk",
            {
                method: "POST",

                headers: {
                    "Content-Type":
                        "application/json"
                },

                body: JSON.stringify({
                    teacher_id:
                        currentUser.id,

                    section_id:
                        Number(
                            filters.section_id
                        ),

                    subject_name:
                        filters.subject_name,

                    grading_period:
                        filters.grading_period,

                    school_year:
                        filters.school_year,

                    semester:
                        filters.semester,

                    grades
                })
            }
        );

        const data =
            await response.json();

        if (
            !response.ok ||
            !data.success
        ) {
            throw new Error(
                data.message ||
                "Failed to save official grades."
            );
        }

        setGradebookMessage(
            data.message ||
            "Official grades saved successfully.",
            "success"
        );

        await loadOfficialGradebook();

    } catch (error) {

        console.error(
            "Save official grades error:",
            error
        );

        setGradebookMessage(
            error.message ||
            "Failed to save official grades.",
            "error"
        );

    } finally {

        if (saveButton) {
            saveButton.disabled = false;
            saveButton.innerHTML = `
                <i class="fa-solid fa-floppy-disk"></i>
                Save All Grades
            `;
        }
    }
}

/* =========================================
   DYNAMIC STUDENT GRADE PROGRESS
========================================= */

function normalizeGradingPeriod(period) {

    const value = String(period || "")
        .trim()
        .toLowerCase();

    if (
        value.includes("1st") ||
        value.includes("first")
    ) {
        return "1st Quarter";
    }

    if (
        value.includes("2nd") ||
        value.includes("second")
    ) {
        return "2nd Quarter";
    }

    if (
        value.includes("3rd") ||
        value.includes("third")
    ) {
        return "3rd Quarter";
    }

    if (
        value.includes("4th") ||
        value.includes("fourth")
    ) {
        return "4th Quarter";
    }

    if (value.includes("final")) {
        return "Final Grade";
    }

    return String(period || "").trim();
}


function getSchoolYearStart(schoolYear) {

    const match = String(schoolYear || "")
        .match(/\d{4}/);

    return match
        ? Number(match[0])
        : 0;
}


function renderStudentGradeProgress(officialGrades) {

    const canvas =
        document.getElementById(
            "progressChart"
        );

    if (
        !canvas ||
        typeof Chart === "undefined"
    ) {
        return;
    }

    const parent = canvas.parentElement;

    let contextLabel =
        document.getElementById(
            "grade-progress-context"
        );

    if (!contextLabel && parent) {

        contextLabel =
            document.createElement("div");

        contextLabel.id =
            "grade-progress-context";

        contextLabel.className =
            "text-xs text-gray-500 -mt-4 mb-5";

        parent.insertBefore(
            contextLabel,
            canvas
        );
    }

    let emptyMessage =
        document.getElementById(
            "grade-progress-empty"
        );

    if (!emptyMessage && parent) {

        emptyMessage =
            document.createElement("div");

        emptyMessage.id =
            "grade-progress-empty";

        emptyMessage.className =
            "hidden py-10 text-center text-sm text-gray-500";

        canvas.insertAdjacentElement(
            "afterend",
            emptyMessage
        );
    }

    const existingChart =
        Chart.getChart(canvas);

    if (existingChart) {
        existingChart.destroy();
    }

    const validGrades =
        Array.isArray(officialGrades)
            ? officialGrades.filter(item =>
                Number.isFinite(
                    Number(item.grade)
                )
            )
            : [];

    if (validGrades.length === 0) {

        canvas.classList.add("hidden");

        if (contextLabel) {
            contextLabel.textContent =
                "Official grade averages by grading period";
        }

        if (emptyMessage) {
            emptyMessage.classList.remove(
                "hidden"
            );

            emptyMessage.innerHTML = `
                <div class="text-4xl mb-3">
                    📈
                </div>

                <p class="font-medium text-gray-700">
                    No grade progress yet
                </p>

                <p class="text-xs text-gray-500 mt-1">
                    Your chart will appear after official grades are recorded.
                </p>
            `;
        }

        return;
    }

    const schoolYears = [
        ...new Set(
            validGrades
                .map(item =>
                    String(
                        item.school_year || ""
                    ).trim()
                )
                .filter(Boolean)
        )
    ];

    const latestSchoolYear =
        schoolYears.sort(
            (a, b) =>
                getSchoolYearStart(b) -
                getSchoolYearStart(a)
        )[0] || "";

    const currentGrades =
        latestSchoolYear
            ? validGrades.filter(item =>
                String(
                    item.school_year || ""
                ).trim() === latestSchoolYear
            )
            : validGrades;

    const gradingPeriods = [
        "1st Quarter",
        "2nd Quarter",
        "3rd Quarter",
        "4th Quarter",
        "Final Grade"
    ];

    const averages =
        gradingPeriods.map(period => {

            const periodGrades =
                currentGrades
                    .filter(item =>
                        normalizeGradingPeriod(
                            item.grading_period
                        ) === period
                    )
                    .map(item =>
                        Number(item.grade)
                    )
                    .filter(grade =>
                        Number.isFinite(grade)
                    );

            if (periodGrades.length === 0) {
                return null;
            }

            const total =
                periodGrades.reduce(
                    (sum, grade) =>
                        sum + grade,
                    0
                );

            return Number(
                (
                    total /
                    periodGrades.length
                ).toFixed(2)
            );
        });

    const hasPeriodData =
        averages.some(
            average => average !== null
        );

    if (!hasPeriodData) {

        canvas.classList.add("hidden");

        if (emptyMessage) {
            emptyMessage.classList.remove(
                "hidden"
            );

            emptyMessage.innerHTML = `
                <div class="text-4xl mb-3">
                    📈
                </div>

                <p class="font-medium text-gray-700">
                    No quarter data available
                </p>

                <p class="text-xs text-gray-500 mt-1">
                    Add a grading period to the official grade records.
                </p>
            `;
        }

        return;
    }

    canvas.classList.remove("hidden");

    if (emptyMessage) {
        emptyMessage.classList.add("hidden");
    }

    if (contextLabel) {
        contextLabel.textContent =
            latestSchoolYear
                ? `School Year ${latestSchoolYear} • Average of all official subjects`
                : "Average of all official subjects";
    }

    createOrReplaceChart(
        canvas,
        {
            type: "line",

            data: {
                labels: gradingPeriods,

                datasets: [
                    {
                        label:
                            "Official Grade Average",

                        data: averages,

                        borderColor:
                            "#2563eb",

                        backgroundColor:
                            "rgba(37, 99, 235, 0.12)",

                        tension: 0.35,
                        borderWidth: 3,
                        pointRadius: 5,
                        pointHoverRadius: 7,
                        spanGaps: false,
                        fill: true
                    }
                ]
            },

            options: {
                responsive: true,
                maintainAspectRatio: true,

                plugins: {
                    legend: {
                        display: false
                    },

                    tooltip: {
                        callbacks: {
                            label: context =>
                                context.parsed.y === null
                                    ? "No grade yet"
                                    : `${context.parsed.y}% average`
                        }
                    }
                },

                scales: {
                    y: {
                        beginAtZero: true,
                        min: 0,
                        max: 100,

                        ticks: {
                            callback: value =>
                                `${value}%`
                        },

                        grid: {
                            color: "#f3f4f6"
                        }
                    }
                }
            }
        }
    );
}


/* =========================================
   STUDENT OFFICIAL GRADES
========================================= */

async function loadStudentOfficialGrades() {

    if (
        currentRole !== "student" ||
        !currentUser.id
    ) {
        return;
    }

    try {

        const response = await fetch(
            `/student/${currentUser.id}/official-grades`
        );

        const data =
            await response.json();

        if (
            !response.ok ||
            !data.success
        ) {
            throw new Error(
                data.message ||
                "Failed to load official grades."
            );
        }

        const officialGrades =
            data.grades || [];

        renderStudentGradeProgress(
            officialGrades
        );

        fullGradesList =
            officialGrades.map(
                item => {

                    const score =
                        Number(item.grade) || 0;

                    const formattedScore =
                        Number.isInteger(score)
                            ? String(score)
                            : score.toFixed(2);

                    return {
                        subject:
                            item.subject_name,

                        code:
                            `${item.grading_period} • ${item.semester}`,

                        score:
                            `${formattedScore}%`,

                        grade:
                            getLetterGrade(
                                score
                            ),

                        status:
                            score >= 75
                                ? "Passed"
                                : "Needs Improvement",

                        instructor:
                            item.teacher_name ||
                            "Teacher not assigned"
                    };
                }
            );

        recentGrades =
            officialGrades
                .slice(0, 4)
                .map(item => {

                    const score =
                        Number(item.grade) || 0;

                    const updatedDate =
                        item.updated_at
                            ? new Date(
                                item.updated_at
                            ).toLocaleDateString(
                                "en-PH",
                                {
                                    month: "short",
                                    day: "numeric"
                                }
                            )
                            : "Latest";

                    return [
                        item.subject_name,
                        item.grading_period,
                        `${score}%`,
                        updatedDate
                    ];
                });

        const numericGrades =
            officialGrades
                .map(
                    item =>
                        Number(item.grade)
                )
                .filter(
                    grade =>
                        Number.isFinite(
                            grade
                        )
                );

        const average =
            numericGrades.length > 0
                ? numericGrades.reduce(
                    (sum, grade) =>
                        sum + grade,
                    0
                ) / numericGrades.length
                : null;

        const formattedAverage =
            average === null
                ? "—"
                : `${
                    Number.isInteger(average)
                        ? average
                        : average.toFixed(2)
                }%`;

        const overallElements = [
            document.getElementById(
                "overall-grade"
            ),

            document.getElementById(
                "report-overall-grade"
            )
        ];

        overallElements.forEach(
            element => {

                if (element) {
                    element.textContent =
                        formattedAverage;
                }
            }
        );

        const reportStatus =
            document.getElementById(
                "report-status"
            );

        if (reportStatus) {

            if (average === null) {
                reportStatus.textContent =
                    "No Grades";

                reportStatus.className =
                    "text-4xl font-bold text-gray-800 mt-1";

            } else if (average >= 75) {
                reportStatus.textContent =
                    "Passing";

                reportStatus.className =
                    "text-4xl font-bold text-emerald-600 mt-1";

            } else {
                reportStatus.textContent =
                    "Needs Improvement";

                reportStatus.className =
                    "text-4xl font-bold text-red-600 mt-1";
            }
        }

        populateFullGrades();
        populateRecentGrades();

    } catch (error) {

        console.error(
            "Load student official grades error:",
            error
        );

        fullGradesList = [];
        recentGrades = [];

        renderStudentGradeProgress([]);

        populateFullGrades();
        populateRecentGrades();
    }
}


/* =========================================
   MANAGE STUDENTS
========================================= */

let managedStudents = [];

let managedStudentsDataTable = null;

function destroyManagedStudentsDataTable() {

    if (managedStudentsDataTable) {

        managedStudentsDataTable.destroy();

        managedStudentsDataTable = null;

    }

}


function initializeManagedStudentsDataTable() {

    const table =
        document.getElementById(
            "managed-students-table"
        );

    if (!table) {

        console.error(
            "managed-students-table not found."
        );

        return;
    }

    if (typeof DataTable === "undefined") {

        console.error(
            "DataTables library did not load."
        );

        return;
    }

    destroyManagedStudentsDataTable();

    managedStudentsDataTable =
        new DataTable(
            table,
            {
                pageLength: 10,

                lengthMenu: [
                    5,
                    10,
                    25,
                    50
                ],

                order: [
                    [0, "asc"]
                ],

                /*
                    Custom search box na ang
                    ginagamit natin sa HTML.
                */

                layout: {
                    topStart:
                        "pageLength",

                    topEnd:
                        null,

                    bottomStart:
                        "info",

                    bottomEnd:
                        "paging"
                },

                /*
                    Huwag i-sort at i-search
                    ang Actions column.
                */

                columnDefs: [
                    {
                        targets: 4,
                        orderable: false,
                        searchable: false
                    }
                ],

                language: {

                    lengthMenu:
                        "Show _MENU_ students",

                    info:
                        "Showing _START_ to _END_ of _TOTAL_ students",

                    infoEmpty:
                        "No students available",

                    emptyTable:
                        "No students found",

                    zeroRecords:
                        "No matching students found"
                }
            }
        );

}

async function loadManagedStudents() {

    const tbody =
        document.getElementById(
            "managed-students-tbody"
        );

    if (!tbody) return;

destroyManagedStudentsDataTable();

tbody.innerHTML = `
        <tr>
            <td
                colspan="5"
                class="px-6 py-12 text-center text-gray-500"
            >
                Loading student accounts...
            </td>
        </tr>
    `;

    try {

        const response = await fetch(
            `/teacher-students/${currentUser.id}`
        );

        const data = await response.json();

        if (
            !response.ok ||
            !data.success
        ) {

            throw new Error(
                data.message ||
                "Failed to load students."
            );

        }

        managedStudents =
            data.students || [];

        updateManagedStudentSummary();
        populateStudentSectionFilter();
        renderManagedStudents(
            managedStudents
        );

    } catch (error) {

        console.error(
            "Load managed students error:",
            error
        );

        tbody.innerHTML = `
            <tr>
                <td
                    colspan="5"
                    class="px-6 py-12 text-center text-red-600"
                >
                    Failed to load student accounts.
                </td>
            </tr>
        `;

    }

}


async function openTeacherAssessment(studentId) {
    const dialog = document.getElementById("teacher-assessment-dialog");
    const title = document.getElementById("teacher-assessment-title");
    const content = document.getElementById("teacher-assessment-content");
    const requestId = String(Number(dialog.dataset.requestId || 0) + 1);
    dialog.dataset.requestId = requestId;
    title.textContent = "Assessment";
    content.textContent = "Loading assessment results…";
    dialog.showModal();
    const isCurrent = () => dialog.open && dialog.dataset.requestId === requestId;
    try {
        const response = await fetch(`/teacher/students/${studentId}/assessment`);
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || "Assessment records are unavailable.");
        if (!isCurrent()) return;
        title.textContent = `Assessment for ${data.student.name}`;
        const dateLabel = value => value ? new Date(value).toLocaleDateString() : "";
        const renderResults = (label, rows, showDate = false) => {
            if (!rows.length) return "";
            return `<section><h4 class="font-semibold mb-1">${escapeHTML(label)}</h4>
                <ul class="text-sm text-gray-700 space-y-1">${rows.map(row => {
                    const entry = [row.subject, `${row.score}/${row.total_questions}`, showDate ? dateLabel(row.taken_at) : ""].filter(Boolean).join(" · ");
                    return `<li>${escapeHTML(entry)}</li>`;
                }).join("")}</ul></section>`;
        };
        content.innerHTML = renderResults("Latest by subject", data.latest, true) +
            data.attempts.map(attempt => renderResults(`Attempt · ${dateLabel(attempt.taken_at)}`, attempt.results)).join("");
        if (!content.innerHTML) content.textContent = data.student.completed
            ? "Marked completed. No scores are available."
            : "Assessment pending. No results yet.";
    } catch (error) {
        if (isCurrent()) content.textContent = error.message;
    }
}

function renderManagedStudents(students) {

    const tbody =
        document.getElementById(
            "managed-students-tbody"
        );

    if (!tbody) return;

    tbody.innerHTML = "";

    if (
        !Array.isArray(students) ||
        students.length === 0
    ) {

        tbody.innerHTML = `
            <tr>
                <td
                    colspan="5"
                    class="px-6 py-12 text-center text-gray-500"
                >
                    No students found.
                </td>
            </tr>
        `;

        return;

    }

    students.forEach(student => {

        const row =
            document.createElement("tr");

        row.className =
            "hover:bg-gray-50 transition-colors";

        const diagnosticCompleted =
            Number(
                student.diagnostic_completed
            ) === 1;

        const diagnosticBadge =
            diagnosticCompleted
                ? `
                    <span class="inline-flex px-3 py-1 rounded-full bg-emerald-100 text-emerald-700 text-xs font-semibold">
                        Completed
                    </span>
                `
                : `
                    <span class="inline-flex px-3 py-1 rounded-full bg-amber-100 text-amber-700 text-xs font-semibold">
                        Pending
                    </span>
                `;

        row.innerHTML = `
            <td class="px-6 py-4">

                <div class="flex items-center gap-3">

                    <div class="w-10 h-10 bg-blue-100 text-blue-600 rounded-2xl flex items-center justify-center font-semibold">
                        ${getStudentInitials(
                            student.name
                        )}
                    </div>

                    <div>

                        <div class="font-semibold text-gray-900">
                            ${escapeHTML(
                                student.name
                            )}
                        </div>

                        <div class="text-xs text-gray-400">
                            Student ID: ${student.id}
                        </div>

                    </div>

                </div>

            </td>

            <td class="px-6 py-4 text-sm text-gray-600">
                ${escapeHTML(
                    student.email
                )}
                ${student.username ? `<div class="text-xs text-gray-500 break-all">Username: ${escapeHTML(student.username)}</div>` : ""}
            </td>

            <td class="px-6 py-4">

                <span class="inline-flex px-3 py-1 rounded-full bg-blue-50 text-blue-700 text-xs font-medium">
                    ${escapeHTML(
                        student.section_name ||
                        "No Section"
                    )}
                </span>

            </td>

            <td class="px-6 py-4 text-center">
                ${diagnosticBadge}
                <button type="button" onclick="openTeacherAssessment(${Number(student.id)})"
                    class="block mx-auto mt-2 text-xs font-semibold text-blue-700 hover:underline">
                    View Assessment
                </button>
            </td>

            <td class="px-6 py-4 text-center">

                <button
                    type="button"
                    onclick="openTeacherStudentInsight(${student.id})"
                    class="px-4 py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-xl text-xs font-semibold"
                >
                    <i class="fa-solid fa-brain mr-1"></i>
                    View AI Profile
                </button>

            </td>
        `;

        tbody.appendChild(row);

        

    });
    initializeManagedStudentsDataTable();

filterManagedStudents();

}


function updateManagedStudentSummary() {

    const totalElement =
        document.getElementById(
            "managed-student-count"
        );

    const completedElement =
        document.getElementById(
            "diagnostic-completed-count"
        );

    const pendingElement =
        document.getElementById(
            "diagnostic-pending-count"
        );

    const completedCount =
        managedStudents.filter(
            student =>
                Number(
                    student.diagnostic_completed
                ) === 1
        ).length;

    const pendingCount =
        managedStudents.length -
        completedCount;

    if (totalElement) {
        totalElement.textContent =
            managedStudents.length;
    }

    if (completedElement) {
        completedElement.textContent =
            completedCount;
    }

    if (pendingElement) {
        pendingElement.textContent =
            pendingCount;
    }

}


function populateStudentSectionFilter() {

    const filter =
        document.getElementById(
            "student-section-filter"
        );

    if (!filter) return;

    const selectedValue =
        filter.value;

    const sections = [
        ...new Set(
            managedStudents
                .map(student =>
                    student.section_name
                )
                .filter(Boolean)
        )
    ].sort();

    filter.innerHTML = `
        <option value="">
            All Sections
        </option>

        ${sections
            .map(section => `
                <option value="${escapeHTML(section)}">
                    ${escapeHTML(section)}
                </option>
            `)
            .join("")}
    `;

    if (
        sections.includes(
            selectedValue
        )
    ) {
        filter.value =
            selectedValue;
    }

}


function filterManagedStudents() {

    if (!managedStudentsDataTable) {
        return;
    }

    const searchInput =
        document.getElementById(
            "student-search"
        );

    const sectionFilter =
        document.getElementById(
            "student-section-filter"
        );

    const searchValue =
        String(
            searchInput?.value || ""
        ).trim();

    const sectionValue =
        String(
            sectionFilter?.value || ""
        ).trim();

    /*
        Search sa buong table:
        student name, email, section, etc.
    */

    managedStudentsDataTable
        .search(searchValue);

    /*
        Column index 2 = Section column.
    */

    managedStudentsDataTable
        .column(2)
        .search(sectionValue);

    managedStudentsDataTable.draw();

}

async function showAddStudentModal() {

    const modal =
        document.getElementById(
            "add-student-modal"
        );

    const sectionSelect =
        document.getElementById(
            "new-student-section"
        );

    const message =
        document.getElementById(
            "add-student-message"
        );

    if (!modal || !sectionSelect) {
        return;
    }

    if (message) {
        message.textContent = "";
    }

    sectionSelect.innerHTML = `
        <option value="">
            Loading sections...
        </option>
    `;

    modal.classList.remove("hidden");

    try {

        const response = await fetch(
            `/sections?teacher_id=${currentUser.id}`
        );

        const sections =
            await response.json();

        if (
            !response.ok ||
            !Array.isArray(sections)
        ) {

            throw new Error(
                "Failed to load sections."
            );

        }

        sectionSelect.innerHTML = `
            <option value="">
                Select a section
            </option>

            ${sections
                .map(section => `
                    <option value="${section.id}">
                        ${escapeHTML(
                            section.section_name
                        )}
                    </option>
                `)
                .join("")}
        `;

    } catch (error) {

        console.error(
            "Load sections error:",
            error
        );

        sectionSelect.innerHTML = `
            <option value="">
                Failed to load sections
            </option>
        `;

    }

}


function closeAddStudentModal() {

    const modal =
        document.getElementById(
            "add-student-modal"
        );

    const form =
        document.getElementById(
            "add-student-form"
        );

    const message =
        document.getElementById(
            "add-student-message"
        );

    if (modal) {
        modal.classList.add("hidden");
    }

    if (form) {
        form.reset();
    }

    if (message) {
        message.textContent = "";
    }

}


function generateTemporaryPassword() {

    const passwordInput =
        document.getElementById(
            "new-student-password"
        );

    if (!passwordInput) return;

    const randomNumber =
        Math.floor(
            1000 +
            Math.random() * 9000
        );

    passwordInput.value =
        `AIcee${randomNumber}`;

}


async function createStudentAccount(event) {

    event.preventDefault();

    const nameInput =
        document.getElementById(
            "new-student-name"
        );

    const emailInput =
        document.getElementById(
            "new-student-email"
        );

    const usernameInput =
        document.getElementById("new-student-username");

    const sectionInput =
        document.getElementById(
            "new-student-section"
        );

    const passwordInput =
        document.getElementById(
            "new-student-password"
        );

    const message =
        document.getElementById(
            "add-student-message"
        );

    if (message) {
        message.className =
            "text-sm text-center min-h-[20px] text-blue-600";

        message.textContent =
            "Creating account...";
    }

    try {

        const response = await fetch(
            "/teacher-students",
            {
                method: "POST",

                headers: {
                    "Content-Type":
                        "application/json"
                },

                body: JSON.stringify({
                    teacher_id:
                        currentUser.id,

                    name:
                        nameInput.value.trim(),

                    email:
                        emailInput.value.trim(),

                    username:
                        usernameInput.value.trim() || undefined,

                    temporary_password:
                        passwordInput.value.trim(),

                    section_id:
                        Number(
                            sectionInput.value
                        )
                })
            }
        );

        const data =
            await response.json();

        if (
            !response.ok ||
            !data.success
        ) {

            throw new Error(
                data.message ||
                "Account creation failed."
            );

        }

        showLegacyAlert(
            `✅ Account created!\n\n` +
            `Student: ${data.student.name}\n` +
            `Email: ${data.student.email}\n` +
            (data.student.username ? `Username: ${data.student.username}\n` : "") +
            `Temporary password: ${passwordInput.value}`
        );

        closeAddStudentModal();

        await loadManagedStudents();

    } catch (error) {

        console.error(
            "Create student error:",
            error
        );

        if (message) {

            message.className =
                "text-sm text-center min-h-[20px] text-red-600";

            message.textContent =
                error.message;

        }

    }

}


function generateRecoveryTemporaryPassword() {

    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
    const secureCrypto = window.crypto;

    // Leave the field blank if a secure browser random source is unavailable.
    // The teacher can still enter a unique password that meets the same rule.
    if (!secureCrypto || typeof secureCrypto.getRandomValues !== "function") {
        return "";
    }

    const passwordLength = 18;
    const maxUnbiasedByte = 256 - (256 % alphabet.length);
    let password = "";

    while (password.length < passwordLength) {
        const randomBytes = new Uint8Array(32);
        secureCrypto.getRandomValues(randomBytes);

        for (const byte of randomBytes) {
            if (byte >= maxUnbiasedByte) continue;
            password += alphabet[byte % alphabet.length];
            if (password.length === passwordLength) break;
        }
    }

    return password;
}


async function resetStudentPassword(
    studentId,
    studentName
) {

    const generatedPassword = generateRecoveryTemporaryPassword();

    const newPassword =
        await showPromptPopup({
            title: "Reset Student Password",
            message:
                `A secure temporary password has been generated for ${studentName}. You may use it or enter a unique password with at least 12 characters. Verify the student's identity in person before sharing it. They must change it after signing in.`,
            defaultValue: generatedPassword,
            inputType: "password",
            confirmText: "Continue",
            required: true,
            minLength: 12
        });

    if (newPassword === null) {
        return;
    }

    const confirmed =
        await showConfirmPopup({
            title: "Confirm Password Reset",
            message:
                `Reset ${studentName}'s password to the temporary password you entered?`,
            confirmText: "Reset Password",
            cancelText: "Cancel",
            type: "danger"
        });

    if (!confirmed) return;

    try {

        const response = await fetch(
            `/teacher-students/${studentId}/reset-password`,
            {
                method: "PUT",

                headers: {
                    "Content-Type":
                        "application/json"
                },

                body: JSON.stringify({
                    teacher_id:
                        currentUser.id,

                    new_password:
                        newPassword.trim()
                })
            }
        );

        const data =
            await response.json();

        if (
            !response.ok ||
            !data.success
        ) {

            throw new Error(
                data.message ||
                "Password reset failed."
            );

        }

        showMessagePopup(
            "Password Reset Successful",
            `Student: ${studentName}
Temporary password: ${newPassword.trim()}

Give it directly to the student after verifying their identity in person. They must change it at sign-in.`,
            "success"
        );

    } catch (error) {

        console.error(
            "Reset password error:",
            error
        );

        showMessagePopup(
            "Password Reset Failed",
            error.message,
            "error"
        );

    }

}


function getStudentInitials(name) {

    return String(name || "S")
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map(word =>
            word.charAt(0).toUpperCase()
        )
        .join("");

}


function escapeJavaScriptString(value) {

    return String(value || "")
        .replace(/\\/g, "\\\\")
        .replace(/'/g, "\\'")
        .replace(/\r/g, "")
        .replace(/\n/g, " ");

}

/* =========================================
   FIRST LOGIN PASSWORD CHANGE
========================================= */

function openFirstLoginPasswordModal() {

    const modal =
        document.getElementById(
            "change-password-modal"
        );

    const form =
        document.getElementById(
            "change-password-form"
        );

    const message =
        document.getElementById(
            "change-password-message"
        );

    if (form) {
        form.reset();
    }

    if (message) {
        message.textContent = "";
    }

    if (modal) {
        modal.classList.remove("hidden");
    }

}


async function submitFirstLoginPassword(event) {

    event.preventDefault();

    const currentPassword =
        document.getElementById(
            "current-password"
        ).value;

    const newPassword =
        document.getElementById(
            "new-password"
        ).value;

    const confirmPassword =
        document.getElementById(
            "confirm-new-password"
        ).value;

    const message =
        document.getElementById(
            "change-password-message"
        );

    const submitButton =
        document.getElementById(
            "change-password-submit"
        );

    if (newPassword !== confirmPassword) {

        message.className =
            "text-sm text-center min-h-[20px] text-red-600";

        message.textContent =
            "New passwords do not match.";

        return;
    }

    if (newPassword.length < 6) {

        message.className =
            "text-sm text-center min-h-[20px] text-red-600";

        message.textContent =
            "Password must contain at least 6 characters.";

        return;
    }

    try {

        submitButton.disabled = true;
        submitButton.textContent =
            "Changing password...";

        message.className =
            "text-sm text-center min-h-[20px] text-blue-600";

        message.textContent =
            "Please wait...";

        const response = await fetch(
            "/change-password",
            {
                method: "PUT",

                headers: {
                    "Content-Type":
                        "application/json"
                },

                body: JSON.stringify({
                    user_id:
                        currentUser.id,

                    current_password:
                        currentPassword,

                    new_password:
                        newPassword
                })
            }
        );

        const data =
            await response.json();

        if (
            !response.ok ||
            !data.success
        ) {

            throw new Error(
                data.message ||
                "Password change failed."
            );
        }

        if (data.token) {
            localStorage.setItem(
                AICEE_TOKEN_KEY,
                data.token
            );
        }

        currentUser.must_change_password = 0;

        localStorage.setItem(
            "user",
            JSON.stringify(currentUser)
        );

        document
            .getElementById(
                "change-password-modal"
            )
            .classList.add("hidden");

        document
            .getElementById("main-app")
            .classList.remove("hidden");

        createSidebar(currentUser.role);
        switchRole(currentUser.role);
        populateProfile();

        await loadDashboard();

        initCharts();

        await checkDiagnosticQuiz();

        showLegacyAlert(
            "✅ Password changed successfully! Welcome to AIcee."
        );

    } catch (error) {

        console.error(
            "First login password error:",
            error
        );

        message.className =
            "text-sm text-center min-h-[20px] text-red-600";

        message.textContent =
            error.message;

    } finally {

        submitButton.disabled = false;
        submitButton.textContent =
            "Change Password";

    }

}

function showForgotPasswordModal() {

    speakAicee("Enter your username or Student Number to start account recovery.", { hold: 4000 });

    const modal =
        document.getElementById(
            "forgot-password-modal"
        );

    const identifierInput =
        document.getElementById(
            "forgot-password-identifier"
        );

    const signInIdentifier =
        document.getElementById("username")?.value.trim() || "";

    const message =
        document.getElementById(
            "forgot-password-message"
        );

    if (message) {
        message.textContent = "";
    }

    if (identifierInput) {
        identifierInput.value = signInIdentifier;
    }

    if (modal) {
        modal.classList.remove("hidden");
    }

}


function closeForgotPasswordModal() {

    const modal =
        document.getElementById(
            "forgot-password-modal"
        );

    const form =
        document.getElementById(
            "forgot-password-form"
        );

    const message =
        document.getElementById(
            "forgot-password-message"
        );

    if (modal) {
        modal.classList.add("hidden");
    }

    if (form) {
        form.reset();
    }

    if (message) {
        message.textContent = "";
    }

}


async function submitForgotPassword(event) {

    event.preventDefault();

    const identifier =
        document
            .getElementById(
                "forgot-password-identifier"
            )
            .value
            .trim();

    const message =
        document.getElementById(
            "forgot-password-message"
        );

    const submitButton =
        document.getElementById(
            "forgot-password-submit"
        );

    try {

        submitButton.disabled = true;
        submitButton.textContent =
            "Checking...";

        message.className =
            "text-sm text-center min-h-[20px] text-blue-600";

        message.textContent =
            "Checking account...";

        const response = await fetch(
            "/forgot-password",
            {
                method: "POST",

                headers: {
                    "Content-Type":
                        "application/json"
                },

                body: JSON.stringify({
                    identifier
                })
            }
        );

        const data =
            await response.json();

        if (
            !response.ok ||
            !data.success
        ) {

            throw new Error(
                data.message ||
                "Unable to process request."
            );

        }

        message.className =
            "text-sm text-center min-h-[20px] text-emerald-600";

        message.textContent =
            data.message;

    } catch (error) {

        console.error(
            "Forgot password error:",
            error
        );

        message.className =
            "text-sm text-center min-h-[20px] text-red-600";

        message.textContent =
            error.message;

    } finally {

        submitButton.disabled = false;
        submitButton.textContent =
            "Continue";

    }

}

/* =========================================
   NOTIFICATIONS
========================================= */

let notificationsLoaded = [];


async function loadNotifications() {

    const countBadge =
        document.getElementById(
            "notif-count"
        );

    const list =
        document.getElementById(
            "notification-list"
        );

    if (!countBadge || !list) return;

    if (
        currentRole !== "teacher" &&
        currentRole !== "student"
    ) {
        countBadge.classList.add("hidden");

        list.innerHTML = `
            <div class="p-6 text-sm text-gray-500 text-center">
                No notifications available.
            </div>
        `;

        return;
    }

    try {

        const response = await fetch(
            `/notifications/${currentUser.id}`
        );

        const data = await response.json();

        if (
            !response.ok ||
            !data.success
        ) {
            throw new Error(
                data.message ||
                "Failed to load notifications."
            );
        }

        notificationsLoaded =
            data.notifications || [];

        const unreadCount =
            Number(data.unread_count) || 0;

        countBadge.textContent =
            unreadCount > 99
                ? "99+"
                : unreadCount;

        if (unreadCount > 0) {
            countBadge.classList.remove("hidden");
        } else {
            countBadge.classList.add("hidden");
        }

        renderNotifications();

    } catch (error) {

        console.error(
            "Notification loading error:",
            error
        );

        list.innerHTML = `
            <div class="p-6 text-sm text-red-600 text-center">
                Failed to load notifications.
            </div>
        `;

    }

}


function renderNotifications() {

    const list =
        document.getElementById(
            "notification-list"
        );

    if (!list) return;

    if (notificationsLoaded.length === 0) {

        list.innerHTML = `
            <div class="p-8 text-center">

                <div class="text-4xl mb-3">
                    🔔
                </div>

                <p class="text-sm font-medium text-gray-700">
                    No notifications yet
                </p>

                <p class="text-xs text-gray-500 mt-1">
                    Grade updates and account requests will appear here.
                </p>

            </div>
        `;

        return;
    }

    list.innerHTML =
        notificationsLoaded
            .map(notification => {

                const isUnread =
                    Number(
                        notification.is_read
                    ) === 0;

                const type =
                    String(
                        notification.type || ""
                    )
                        .trim()
                        .toLowerCase();

                const isGradeNotification =
                    type === "official_grade";

                const iconClass =
                    isGradeNotification
                        ? "bg-blue-100 text-blue-600"
                        : "bg-amber-100 text-amber-600";

                const icon =
                    isGradeNotification
                        ? "fa-chart-line"
                        : "fa-key";

                const date =
                    new Date(
                        notification.created_at
                    );

                const formattedDate =
                    date.toLocaleString(
                        "en-PH",
                        {
                            month: "short",
                            day: "numeric",
                            hour: "numeric",
                            minute: "2-digit"
                        }
                    );

                return `
                    <button
                        type="button"
                        onclick="openNotification(${notification.id})"
                        class="w-full text-left px-5 py-4 border-b border-gray-100 hover:bg-gray-50 ${
                            isUnread
                                ? "bg-blue-50/60"
                                : "bg-white"
                        }"
                    >

                        <div class="flex items-start gap-3">

                            <div class="w-10 h-10 ${iconClass} rounded-2xl flex items-center justify-center shrink-0">
                                <i class="fa-solid ${icon}"></i>
                            </div>

                            <div class="flex-1 min-w-0">

                                <div class="flex items-center gap-2">

                                    <p class="text-sm font-semibold text-gray-900">
                                        ${escapeHTML(
                                            notification.title
                                        )}
                                    </p>

                                    ${
                                        isUnread
                                            ? `
                                                <span class="w-2 h-2 bg-blue-600 rounded-full"></span>
                                            `
                                            : ""
                                    }

                                </div>

                                <p class="text-sm text-gray-600 mt-1">
                                    ${escapeHTML(
                                        notification.message
                                    )}
                                </p>

                                <p class="text-xs text-gray-400 mt-2">
                                    ${formattedDate}
                                </p>

                            </div>

                        </div>

                    </button>
                `;

            })
            .join("");

}


async function toggleNotifications() {

    const dropdown =
        document.getElementById(
            "notification-dropdown"
        );

    if (!dropdown) return;

    const willOpen =
        dropdown.classList.contains(
            "hidden"
        );

    dropdown.classList.toggle(
        "hidden"
    );

    if (willOpen) {
        await loadNotifications();
    }

}


async function openNotification(notificationId) {

    const notification =
        notificationsLoaded.find(
            item =>
                Number(item.id) ===
                Number(notificationId)
        );

    if (!notification) {

        showMessagePopup(
            "Notification Unavailable",
            "This notification could not be found.",
            "error"
        );

        return;
    }

    if (
        Number(notification.is_read) === 0
    ) {

        try {

            const response = await fetch(
                `/notifications/${notificationId}/read`,
                {
                    method: "PUT",

                    headers: {
                        "Content-Type":
                            "application/json"
                    },

                    body: JSON.stringify({
                        user_id:
                            currentUser.id
                    })
                }
            );

            const data =
                await response.json();

            if (
                response.ok &&
                data.success
            ) {
                notification.is_read = 1;
            }

        } catch (error) {

            console.error(
                "Mark notification read error:",
                error
            );

        }

    }

    const dropdown =
        document.getElementById(
            "notification-dropdown"
        );

    if (dropdown) {
        dropdown.classList.add("hidden");
    }

    const type =
        String(notification.type || "")
            .trim()
            .toLowerCase();

    if (type === "official_grade") {
        await loadNotifications();
        await navigateTo("grades");
        return;
    }

    if (type !== "password_reset") {
        await loadNotifications();

        showMessagePopup(
            notification.title || "Notification",
            notification.message ||
                "You have a new notification.",
            "success"
        );

        return;
    }

    const studentName =
        notification.actor_name ||
        "Unknown Student";

    const studentEmail =
        notification.actor_email ||
        "No email available";

    const sectionName =
        notification.section_name ||
        "No section";

    const shouldOpenStudents =
        await showConfirmPopup({

            title:
                "Password Reset Request",

            message:
                `${notification.message}\n\n` +
                `Student: ${studentName}\n` +
                `Email: ${studentEmail}\n` +
                `Section: ${sectionName}`,

            confirmText:
                "Manage Student",

            cancelText:
                "Close",

            type:
                "notification"

        });

    await loadNotifications();

    if (!shouldOpenStudents) {
        return;
    }

    await navigateTo("students");

}

let teacherSubmissions = [];
let selectedSubmissionForReview = null;


async function loadTeacherSubmissions() {

    const container =
        document.getElementById(
            "teacher-submissions-list"
        );

    if (!container) return;

    container.innerHTML = `
        <div class="bg-white border rounded-3xl p-8 text-gray-500">
            Loading submissions...
        </div>
    `;

    try {

        const response = await fetch(
            `/assignment-submissions/teacher/${currentUser.id}`
        );

        const data =
            await response.json();

        if (
            !response.ok ||
            !data.success
        ) {

            throw new Error(
                data.message ||
                "Failed to load submissions."
            );

        }

        teacherSubmissions =
            data.submissions || [];

        renderTeacherSubmissions();

    } catch (error) {

        console.error(
            "Teacher submissions error:",
            error
        );

        container.innerHTML = `
            <div class="bg-red-50 text-red-600 rounded-3xl p-8">
                Failed to load student submissions.
            </div>
        `;

    }

}


function renderTeacherSubmissions() {

    const container =
        document.getElementById(
            "teacher-submissions-list"
        );

    const totalCount =
        document.getElementById(
            "submission-total-count"
        );

    const pendingCount =
        document.getElementById(
            "submission-pending-count"
        );

    const gradedCount =
        document.getElementById(
            "submission-graded-count"
        );

    const pending =
        teacherSubmissions.filter(
            item =>
                item.status === "submitted"
        ).length;

    const graded =
        teacherSubmissions.filter(
            item =>
                item.status === "graded"
        ).length;

    if (totalCount) {
        totalCount.textContent =
            teacherSubmissions.length;
    }

    if (pendingCount) {
        pendingCount.textContent =
            pending;
    }

    if (gradedCount) {
        gradedCount.textContent =
            graded;
    }

    if (!container) return;

    if (teacherSubmissions.length === 0) {

        container.innerHTML = `
            <div class="bg-white border rounded-3xl p-10 text-center">

                <div class="text-5xl mb-4">
                    📭
                </div>

                <h3 class="font-semibold text-gray-800">
                    No submissions yet
                </h3>

                <p class="text-sm text-gray-500 mt-2">
                    Student work will appear here after submission.
                </p>

            </div>
        `;

        return;
    }

    container.innerHTML =
        teacherSubmissions
            .map(submission => {

                const isGraded =
                    submission.status ===
                    "graded";

                return `
                    <div class="bg-white border border-gray-100 rounded-3xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">

                        <div class="flex items-start gap-4">

                            <div class="w-12 h-12 ${
                                isGraded
                                    ? "bg-emerald-100 text-emerald-600"
                                    : "bg-amber-100 text-amber-600"
                            } rounded-2xl flex items-center justify-center text-xl shrink-0">

                                <i class="fa-solid ${
                                    isGraded
                                        ? "fa-check"
                                        : "fa-clock"
                                }"></i>

                            </div>

                            <div>

                                <h3 class="font-semibold text-lg text-gray-900">
                                    ${escapeHTML(
                                        submission.assignment_title
                                    )}
                                </h3>

                                <p class="text-sm text-gray-600 mt-1">
                                    ${escapeHTML(
                                        submission.student_name
                                    )}
                                    •
                                    ${escapeHTML(
                                        submission.section_name
                                    )}
                                </p>

                                <p class="text-xs text-gray-500 mt-2">
                                    Submitted:
                                    ${formatAssignmentDate(
                                        submission.submitted_at
                                    )}
                                </p>

                            </div>

                        </div>

                        <div class="flex items-center gap-3">

                            <span class="px-4 py-2 rounded-full text-xs font-semibold ${
                                isGraded
                                    ? "bg-emerald-100 text-emerald-700"
                                    : "bg-amber-100 text-amber-700"
                            }">

                                ${
                                    isGraded
                                        ? `${submission.score}%`
                                        : "Pending Review"
                                }

                            </span>

                            <button
                                type="button"
                                onclick="openSubmissionReview(${submission.id})"
                                class="px-5 py-2.5 bg-violet-600 hover:bg-violet-700 text-white rounded-2xl text-sm font-medium"
                            >
                                ${
                                    isGraded
                                        ? "Review Grade"
                                        : "Grade"
                                }
                            </button>

                        </div>

                    </div>
                `;

            })
            .join("");

}


function openSubmissionReview(submissionId) {

    const submission =
        teacherSubmissions.find(
            item =>
                Number(item.id) ===
                Number(submissionId)
        );

    if (!submission) return;

    selectedSubmissionForReview =
        submission;

    document.getElementById(
        "review-submission-title"
    ).textContent =
        submission.assignment_title;

    document.getElementById(
        "review-submission-student"
    ).textContent =
        `${submission.student_name} • ${submission.section_name}`;

    document.getElementById(
        "review-submission-answer"
    ).textContent =
        submission.answer_text ||
        "No written answer was submitted.";

    document.getElementById(
        "review-submission-score"
    ).value =
        submission.score ?? "";

    document.getElementById(
        "review-submission-feedback"
    ).value =
        submission.feedback || "";

    const fileLink =
        document.getElementById(
            "review-submission-file"
        );

    if (submission.file) {

        fileLink.href = "#";
        fileLink.onclick = async event => {
            event.preventDefault();
            try {
                const response = await fetch(`/assignment-submissions/${submission.id}/file`);
                if (!response.ok) throw new Error("The submission attachment could not be loaded.");
                const url = URL.createObjectURL(await response.blob());
                const link = document.createElement("a");
                link.href = url;
                link.download = String(submission.file).split("/").pop() || "assignment";
                link.click();
                setTimeout(() => URL.revokeObjectURL(url), 60000);
            } catch (error) {
                showMessagePopup("Submission file", error.message, "error");
            }
        };

        fileLink.classList.remove(
            "hidden"
        );

        fileLink.classList.add(
            "flex"
        );

    } else {

        fileLink.onclick = null;
        fileLink.classList.add("hidden");
        fileLink.classList.remove("flex");

    }

    document.getElementById(
        "review-submission-message"
    ).textContent = "";

    document.getElementById(
        "submission-review-modal"
    ).classList.remove("hidden");

}


function closeSubmissionReviewModal() {

    document.getElementById(
        "submission-review-modal"
    ).classList.add("hidden");

    selectedSubmissionForReview =
        null;

}


async function saveSubmissionGrade(event) {

    event.preventDefault();

    if (!selectedSubmissionForReview) {
        return;
    }

    const scoreInput =
        document.getElementById(
            "review-submission-score"
        );

    const feedbackInput =
        document.getElementById(
            "review-submission-feedback"
        );

    const message =
        document.getElementById(
            "review-submission-message"
        );

    const button =
        document.getElementById(
            "save-submission-grade-button"
        );

    const score =
        Number(scoreInput.value);

    if (
        !Number.isFinite(score) ||
        score < 0 ||
        score > 100
    ) {

        message.textContent =
            "Please enter a score from 0 to 100.";

        message.className =
            "text-sm text-center min-h-[20px] text-red-600";

        return;
    }

    button.disabled = true;
    button.textContent =
        "Saving...";

    try {

        const response = await fetch(
            `/assignment-submissions/${selectedSubmissionForReview.id}/grade`,
            {
                method: "PUT",

                headers: {
                    "Content-Type":
                        "application/json"
                },

                body: JSON.stringify({
                    teacher_id:
                        currentUser.id,

                    score,

                    feedback:
                        feedbackInput.value.trim()
                })
            }
        );

        const data =
            await response.json();

        if (
            !response.ok ||
            !data.success
        ) {

            throw new Error(
                data.message ||
                "Failed to save grade."
            );

        }

        closeSubmissionReviewModal();

        showMessagePopup(
            "Grade Saved",
            "The student's grade and feedback were saved successfully.",
            "success"
        );

        await loadTeacherSubmissions();

    } catch (error) {

        console.error(
            "Save grade error:",
            error
        );

        message.textContent =
            error.message;

        message.className =
            "text-sm text-center min-h-[20px] text-red-600";

    } finally {

        button.disabled = false;
        button.textContent =
            "Save Grade";

    }

}
