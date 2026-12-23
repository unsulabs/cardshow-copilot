import { createHash } from 'node:crypto';

// Adapt only the two aliases emitted by the model, before OpenClaw validates the call.
export function normalizeExec(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return args;
  let out = args;
  for (const [alias, canonical] of [['timeout','timeoutSeconds'],['cwd','workdir']]) {
    if (!Object.hasOwn(args, alias)) continue;
    const value = args[alias];
    if (Object.hasOwn(args, canonical)) throw new Error('Conflicting exec arguments: '+alias);
    if (alias === 'timeout' ? !Number.isSafeInteger(value) || value < 1 || value > 600 :
      typeof value !== 'string' || !value.trim() || value.includes('\0')) throw new Error('Invalid exec argument: '+alias);
    if (out === args) out = {...args};
    out[canonical] = value;
    delete out[alias];
  }
  return out;
}

export function adaptExec(source) {
  if (createHash('sha256').update(source).digest('hex') !== 'd194a5dfb04944478cb566f5eb8c3d4ccbafe0ee93df29180a148509d48e4837')
    throw new Error('Unrecognized OpenClaw exec implementation');
  const src = Buffer.from(source).toString('utf8');
  const site = /assertSupportedExecParams\(([eo])\);/g;
  if (src.match(site)?.length !== 2) throw new Error('Unexpected validation sites');
  return src.replace(site, (_,arg)=>arg+'=('+normalizeExec.toString()+')('+arg+');assertSupportedExecParams('+arg+');');
}
