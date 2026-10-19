const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const appRoot = path.resolve(__dirname, '..');
const targets = [
  path.join(appRoot, 'lib'),
  path.join(appRoot, 'contexts', 'RageConstants.ts'),
];

function listTypeScriptFiles(target) {
  const stat = fs.statSync(target);
  if (stat.isFile()) return [target];

  return fs.readdirSync(target, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(target, entry.name);
    if (entry.isDirectory()) return listTypeScriptFiles(entryPath);
    return entry.isFile() && /\.tsx?$/.test(entry.name) ? [entryPath] : [];
  });
}

function findAliasLines(filePath) {
  const source = fs.readFileSync(filePath, 'utf8');
  const scriptKind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );
  const lines = new Set();

  function recordSpecifier(node) {
    if (node && ts.isStringLiteralLike(node) && node.text.startsWith('@/')) {
      lines.add(sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1);
    }
  }

  function isRequireExpression(node) {
    if (ts.isIdentifier(node)) return node.text === 'require';
    return (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'require'
    );
  }

  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      recordSpecifier(node.moduleSpecifier);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      recordSpecifier(node.moduleReference.expression);
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        isRequireExpression(node.expression))
    ) {
      recordSpecifier(node.arguments[0]);
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return [...lines].sort((a, b) => a - b);
}

const violations = targets
  .flatMap(listTypeScriptFiles)
  .flatMap((filePath) =>
    findAliasLines(filePath).map(
      (line) => `${path.relative(appRoot, filePath)}:${line}`,
    ),
  );

if (violations.length > 0) {
  console.error('Test-reachable modules must use relative imports, not @/ aliases:');
  for (const violation of violations) console.error(`  ${violation}`);
  process.exitCode = 1;
}