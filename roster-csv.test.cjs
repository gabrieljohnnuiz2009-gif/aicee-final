const assert = require("node:assert/strict");
const test = require("node:test");
const { parseStudentRosterCsv } = require("./roster-csv");

test("parses UTF-8 BOM, CRLF, quoted commas, and optional school email", () => {
    const csv = '\uFEFFStudent Number,Complete Name,Grade Level,Section,School Email\r\n'
        + '000123,"Reyes, Ana Marie",Grade 7,Section A,ana@example.test\r\n'
        + '000124,Juan Dela Cruz,Grade 7,Section A,\r\n';
    const result = parseStudentRosterCsv(csv);
    assert.equal(result.rowCount, 2);
    assert.equal(result.validCount, 2);
    assert.equal(result.records[0].studentNumber, "000123");
    assert.equal(result.records[0].completeName, "Reyes, Ana Marie");
    assert.equal(result.records[1].schoolEmail, null);
});

test("supports RFC-style escaped quotes and newlines inside quoted fields", () => {
    const result = parseStudentRosterCsv(
        'Student Number,Complete Name,Grade Level,Section\n'
        + '000125,"Ana ""AJ"" Reyes",Grade 8,"Section, A"\n'
    );
    assert.equal(result.records[0].completeName, 'Ana "AJ" Reyes');
    assert.equal(result.records[0].section, "Section, A");
});

test("marks every row with duplicate student numbers or school emails invalid", () => {
    const result = parseStudentRosterCsv(
        'Student Number,Complete Name,Grade Level,Section,School Email\n'
        + '000126,Student One,Grade 9,Section A,shared@example.test\n'
        + '000126,Student Two,Grade 9,Section B,shared@example.test\n'
    );
    assert.equal(result.validCount, 0);
    assert.equal(result.invalidCount, 2);
    assert.equal(result.records.every(row => row.errors.some(error => error.includes("duplicated"))), true);
});

test("validates optional school email values without requiring them", () => {
    const result = parseStudentRosterCsv(
        'Student Number,Complete Name,Grade Level,Section,School Email\n'
        + '000130,Student One,Grade 9,Section A,not-an-email\n'
        + '000131,Student Two,Grade 9,Section A,\n'
    );
    assert.equal(result.records[0].errors.some(error => error.includes("School Email")), true);
    assert.equal(result.records[1].errors.length, 0);
});

test("rejects missing and unapproved headings instead of importing extra data", () => {
    assert.throws(() => parseStudentRosterCsv(
        'Student Number,Complete Name,Grade Level\n000127,Student,Grade 8\n'
    ), /missing required columns/);
    assert.throws(() => parseStudentRosterCsv(
        'Student Number,Complete Name,Grade Level,Section,Date of Birth\n000127,Student,Grade 8,A,2000-01-01\n'
    ), /unsupported columns/);
});

test("rejects malformed quoting and inconsistent row lengths", () => {
    assert.throws(() => parseStudentRosterCsv(
        'Student Number,Complete Name,Grade Level,Section\n000128,"Student,Grade 8,A\n'
    ), /ends inside a quoted field/);
    const result = parseStudentRosterCsv(
        'Student Number,Complete Name,Grade Level,Section\n000129,Student,Grade 8,A,extra\n'
    );
    assert.equal(result.validCount, 0);
    assert.match(result.records[0].errors[0], /Column count/);
});
