/** true quando a ação NÃO concluiu: há error, fields com chave ou avisos não vazios. */
export function deuErro(s: unknown): boolean {
  if (!s || typeof s !== "object") return false;
  const st = s as { error?: unknown; fields?: unknown; avisos?: unknown };
  if (typeof st.error === "string" && st.error) return true;
  if (st.fields && typeof st.fields === "object" && Object.keys(st.fields).length > 0) return true;
  if (Array.isArray(st.avisos) && st.avisos.length > 0) return true;
  return false;
}
