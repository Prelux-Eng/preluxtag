/*
 * Confere o que o ambiente local precisa antes de carregar o banco e as
 * funções. Assim o terminal mostra o que instalar, e não um erro do Node.
 * Este módulo não importa nada pesado: precisa rodar antes do PGlite.
 */
import * as nodeModule from "node:module";

export function checkRequirements() {
  const problems = [];
  // As funções são .ts carregadas com remoção de tipos e ganchos de módulo do Node.
  if (typeof nodeModule.registerHooks !== "function" || !process.features?.typescript) {
    problems.push(`Atualize o Node.js: o ambiente precisa de uma versão que rode TypeScript sem compilação e foi testado na 26. A versão instalada é a ${process.version}.`);
  }
  try {
    import.meta.resolve("@electric-sql/pglite");
  } catch {
    problems.push("Falta o PGlite. Na raiz do repositório, instale as dependências de desenvolvimento com pnpm install --frozen-lockfile ou npm install.");
  }
  return problems;
}
