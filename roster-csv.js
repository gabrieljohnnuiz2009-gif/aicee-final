const MAX_ROSTER_CSV_BYTES = 5 * 1024 * 1024;
const MAX_ROSTER_ROWS = 10_000;
const STUDENT_NUMBER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const REQUIRED_HEADERS = [
    ["studentnumber", "studentNumber"],
    ["completename", "completeName"],
    ["gradelevel", "gradeLevel"],
    ["section", "section"]
];
const OPTIONAL_HEADERS = [["schoolemail", "schoolEmail"]];

function normalizeHeader(value) {
    return String(value || "").replace(/^\uFEFF/, "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

function parseCsvRows(text) {
    let input = String(text || "").replace(/^\uFEFF/, "");
    if (Buffer.byteLength(input, "utf8") > MAX_ROSTER_CSV_BYTES) {
        throw new RangeError("CSV exceeds the 5 MB upload limit.");
    }
    if (input.includes("\0")) throw new TypeError("CSV contains an unsupported null character.");

    const rows = [];
    let row = [];
    let field = "";
    let inQuotes = false;
    let quoteClosed = false;

    for (let index = 0; index < input.length; index += 1) {
        const character = input[index];
        const next = input[index + 1];

        if (inQuotes) {
            if (character === '"' && next === '"') {
                field += '"';
                index += 1;
            } else if (character === '"') {
                inQuotes = false;
                quoteClosed = true;
            } else {
                field += character;
            }
            continue;
        }

        if (quoteClosed && character !== "," && character !== "\r" && character !== "\n" && character !== " " && character !== "\t") {
            throw new TypeError("CSV has unexpected text after a closing quote.");
        }

        if (character === '"') {
            if (field.trim()) throw new TypeError("CSV contains a quote inside an unquoted field.");
            field = "";
            inQuotes = true;
            quoteClosed = false;
        } else if (character === ",") {
            row.push(field.trim());
            field = "";
            quoteClosed = false;
        } else if (character === "\r" || character === "\n") {
            if (character === "\r" && next === "\n") index += 1;
            row.push(field.trim());
            if (row.some(cell => cell !== "")) rows.push(row);
            if (rows.length > MAX_ROSTER_ROWS + 1) throw new RangeError("CSV exceeds the 10,000 student row limit.");
            row = [];
            field = "";
            quoteClosed = false;
        } else {
            field += character;
        }
    }

    if (inQuotes) throw new TypeError("CSV ends inside a quoted field.");
    row.push(field.trim());
    if (row.some(cell => cell !== "")) rows.push(row);
    if (rows.length > MAX_ROSTER_ROWS + 1) throw new RangeError("CSV exceeds the 10,000 student row limit.");
    return rows;
}

function parseStudentRosterCsv(text) {
    const rows = parseCsvRows(text);
    if (rows.length < 2) throw new TypeError("CSV must include a header and at least one student row.");

    const headers = rows[0].map(normalizeHeader);
    if (headers.some(header => !header)) throw new TypeError("CSV contains a blank column heading.");
    if (new Set(headers).size !== headers.length) throw new TypeError("CSV contains duplicate column headings.");

    const allowed = new Map([...REQUIRED_HEADERS, ...OPTIONAL_HEADERS]);
    const unknownHeaders = headers.filter(header => !allowed.has(header));
    if (unknownHeaders.length) throw new TypeError("CSV has unsupported columns. Use only Student Number, Complete Name, Grade Level, Section, and optional School Email.");

    const positions = new Map(headers.map((header, index) => [allowed.get(header), index]));
    const missing = REQUIRED_HEADERS.filter(([header]) => !headers.includes(header)).map(([, field]) => field);
    if (missing.length) throw new TypeError(`CSV is missing required columns: ${missing.join(", ")}.`);

    const records = [];
    const errorsByRow = new Map();
    const studentNumberRows = new Map();
    const emailRows = new Map();

    for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
        const cells = rows[rowIndex];
        const rowNumber = rowIndex + 1;
        const errors = [];
        if (cells.length !== headers.length) errors.push("Column count does not match the header.");

        const value = field => {
            const position = positions.get(field);
            return position === undefined ? "" : String(cells[position] || "").trim();
        };

        const studentNumber = value("studentNumber");
        const completeName = value("completeName");
        const gradeLevel = value("gradeLevel");
        const section = value("section");
        const schoolEmail = value("schoolEmail").toLowerCase() || null;

        if (!studentNumber) errors.push("Student Number is required.");
        else if (!STUDENT_NUMBER_PATTERN.test(studentNumber)) errors.push("Student Number must match the current username format (1–64 letters, numbers, dots, underscores, or hyphens; start with a letter or number).");
        if (!completeName) errors.push("Complete Name is required.");
        else if (completeName.length > 100) errors.push("Complete Name exceeds the current 100-character account limit.");
        if (!gradeLevel) errors.push("Grade Level is required.");
        else if (gradeLevel.length > 100) errors.push("Grade Level exceeds 100 characters.");
        if (!section) errors.push("Section is required.");
        else if (section.length > 100) errors.push("Section exceeds the current 100-character section-name limit.");
        if (schoolEmail && (schoolEmail.length > 254 || !EMAIL_PATTERN.test(schoolEmail))) {
            errors.push("School Email must be a valid email address no longer than 254 characters.");
        }

        const record = { rowNumber, studentNumber, completeName, gradeLevel, section, schoolEmail };
        records.push(record);

        if (studentNumber && STUDENT_NUMBER_PATTERN.test(studentNumber)) {
            const key = studentNumber.toLowerCase();
            if (!studentNumberRows.has(key)) studentNumberRows.set(key, []);
            studentNumberRows.get(key).push(rowNumber);
        }
        if (schoolEmail && schoolEmail.includes("@")) {
            if (!emailRows.has(schoolEmail)) emailRows.set(schoolEmail, []);
            emailRows.get(schoolEmail).push(rowNumber);
        }
        if (errors.length) errorsByRow.set(rowNumber, errors);
    }

    for (const rowNumbers of studentNumberRows.values()) {
        if (rowNumbers.length > 1) {
            for (const rowNumber of rowNumbers) {
                const errors = errorsByRow.get(rowNumber) || [];
                errors.push("Student Number is duplicated in this CSV.");
                errorsByRow.set(rowNumber, errors);
            }
        }
    }

    for (const rowNumbers of emailRows.values()) {
        if (rowNumbers.length > 1) {
            for (const rowNumber of rowNumbers) {
                const errors = errorsByRow.get(rowNumber) || [];
                errors.push("School Email is duplicated in this CSV.");
                errorsByRow.set(rowNumber, errors);
            }
        }
    }

    return {
        records: records.map(record => ({
            ...record,
            errors: errorsByRow.get(record.rowNumber) || []
        })),
        rowCount: records.length,
        validCount: records.filter(record => !errorsByRow.has(record.rowNumber)).length,
        invalidCount: errorsByRow.size
    };
}

module.exports = {
    MAX_ROSTER_CSV_BYTES,
    MAX_ROSTER_ROWS,
    parseStudentRosterCsv
};
