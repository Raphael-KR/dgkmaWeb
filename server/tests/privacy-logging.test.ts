import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const protectedFiles = [
  "routes.ts",
  "integrations/kakao/kakao-client.ts",
  "integrations/google-sheets.ts",
  "integrations/object-storage/routes.ts",
  "integrations/object-storage/objectStorage.ts",
  "storage.ts",
  "modules/content/comment-routes.ts",
  "modules/dues/accounting-ledger.ts",
  "modules/identity/registration-support.ts",
  "modules/identity/kakao-authorization.ts",
  "modules/identity/kakao-profile.ts",
  "modules/identity/kakao-login-session.ts",
  "modules/identity/kakao-login.ts",
  "modules/identity/member-registration-routes.ts",
  "modules/identity/member-registration-storage.ts",
  "modules/identity/profile-routes.ts",
  "modules/registry/alumni-record-storage.ts",
  "modules/registry/directory-storage.ts",
  "modules/registry/pending-registration-storage.ts",
  "modules/registry/pending-registration-review.ts",
  "modules/events/event-member-policy.ts",
  ...["identity", "registry", "content", "events", "dues"].flatMap((domain) => [
    `modules/${domain}/routes.ts`,
    `modules/${domain}/storage.ts`,
  ]),
];

const sensitiveIdentifiers = new Set([
  "rows",
  "row",
  "user",
  "finalUser",
  "userInfo",
  "userData",
  "alumniData",
  "googleResults",
  "name",
  "email",
  "mobile",
  "phone",
  "phoneNumber",
  "address",
  "birthday",
  "description",
  "memo",
  "birthDate",
  "residenceAddress",
  "suggestedBirthDate",
  "suggestedAddress",
  "shipping_address",
  "serviceTerms",
  "kakaoId",
  "accessToken",
  "code",
  "error",
  "err",
]);

const sensitiveProperties = new Set([
  "name",
  "email",
  "mobile",
  "phone",
  "phoneNumber",
  "address",
  "birthday",
  "birthDate",
  "residenceAddress",
  "suggestedBirthDate",
  "suggestedAddress",
  "shipping_address",
  "serviceTerms",
  "kakaoId",
  "accessToken",
  "userData",
]);

function isConsoleCall(node: ts.Node): node is ts.CallExpression {
  return (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === "console"
  );
}

function containsSensitiveValue(node: ts.Node, checker: ts.TypeChecker): boolean {
  if (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)) {
    return false;
  }
  if (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "getErrorType"
  ) {
    return false;
  }
  if (ts.isPropertyAccessExpression(node)) {
    if (node.name.text === "length") {
      return false;
    }
    if (sensitiveProperties.has(node.name.text)) {
      return true;
    }
    // Fixed diagnostic codes are safe; arbitrary strings and sensitive field names are not.
    const type = checker.getTypeAtLocation(node);
    const values = type.isUnion() ? type.types : [type];
    if (values.every((value) => (value.flags & ts.TypeFlags.StringLiteral) !== 0)) return false;
    return containsSensitiveValue(node.expression, checker);
  }
  if (ts.isPropertyAssignment(node)) {
    return containsSensitiveValue(node.initializer, checker);
  }
  if (
    ts.isElementAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    (node.expression.text === "rows" || node.expression.text === "row")
  ) {
    return true;
  }
  if (ts.isIdentifier(node) && sensitiveIdentifiers.has(node.text)) {
    return true;
  }

  let found = false;
  ts.forEachChild(node, (child) => {
    if (!found && containsSensitiveValue(child, checker)) {
      found = true;
    }
  });
  return found;
}

test("protected server logs contain no personal source values", async () => {
  const violations: string[] = [];

  const config = ts.readConfigFile("tsconfig.json", ts.sys.readFile);
  assert.equal(config.error, undefined);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, process.cwd());
  assert.deepEqual(parsed.errors, []);
  const paths = protectedFiles.map((file) => fileURLToPath(new URL(`../${file}`, import.meta.url)));
  // Local definitions suffice for bounded diagnostics; unresolved external types stay blocked.
  const program = ts.createProgram(parsed.fileNames, {
    ...parsed.options,
    noResolve: true,
    types: [],
  });
  const checker = program.getTypeChecker();

  for (const [index, fileName] of protectedFiles.entries()) {
    const sourceFile = program.getSourceFile(paths[index]);
    assert.ok(sourceFile, `missing source: ${fileName}`);

    function visit(node: ts.Node): void {
      if (
        isConsoleCall(node) &&
        node.arguments.some((argument) => containsSensitiveValue(argument, checker))
      ) {
        const line = node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1;
        violations.push(`${fileName}:${line}`);
      }
      ts.forEachChild(node, visit);
    }

    visit(sourceFile);
  }

  assert.deepEqual(violations, []);
});

test("request logging never captures JSON response bodies", async () => {
  const indexUrl = new URL("../index.ts", import.meta.url);
  const source = await readFile(indexUrl, "utf8");

  assert.doesNotMatch(source, /res\.json\s*=/);
});
