export function checkChat(turn, answer, expectedDenials=false) {
  if (!answer?.trim()) return 'No final text';
  const last=turn.at(-1);
  if (last?.role!=='assistant' || last.stopReason!=='stop') return 'Incomplete response';
  if (last.provider!=='opencode-go'||last.model!=='deepseek-v4.1-flash') return 'Unexpected model';
  const results=turn.filter(m=>m.role==='toolResult');
  if (!results.some(m=>m.toolName==='exec')) return 'No exec evidence';
  if (results.some(m=>m.isError && !(expectedDenials && m.toolName==='exec' &&
      /denied|forbidden|blocked|403/i.test(JSON.stringify(m.content))))) return 'Tool failed';
  return null; // Denials still require independent OCSF decisions.
}
