/** Regras do grupo "FuiChamadoBot" ou, na falta dele, do grupo "*" (RFC 9309). */
export function isAllowedByRobots(robots: string, path: string): boolean {
  const groups: { agents: string[]; rules: { allow: boolean; pattern: string }[] }[] = [];
  let readingAgents = false;
  for (const line of robots.split(/\r?\n/)) {
    const match = /^\s*([\w-]+)\s*:\s*([^#]*)/.exec(line);
    if (!match) continue;
    const field = match[1]!.toLowerCase();
    const value = match[2]!.trim();
    if (field === "user-agent") {
      if (!readingAgents) groups.push({ agents: [], rules: [] });
      groups.at(-1)!.agents.push(value.toLowerCase());
      readingAgents = true;
    } else if (field === "allow" || field === "disallow") {
      readingAgents = false;
      if (value) groups.at(-1)?.rules.push({ allow: field === "allow", pattern: value });
    }
  }
  const own = groups.filter((g) => g.agents.includes("fuichamadobot"));
  const applicable = own.length > 0 ? own : groups.filter((g) => g.agents.includes("*"));

  // Vence a regra mais longa; em empate, a que permite.
  let best = { allow: true, length: -1 };
  for (const { allow, pattern } of applicable.flatMap((g) => g.rules)) {
    if (!matches(pattern, path)) continue;
    if (pattern.length > best.length || (pattern.length === best.length && allow)) {
      best = { allow, length: pattern.length };
    }
  }
  return best.allow;
}

function matches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$");
  const source = (anchored ? pattern.slice(0, -1) : pattern)
    .split("*")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${source}${anchored ? "$" : ""}`).test(path);
}
