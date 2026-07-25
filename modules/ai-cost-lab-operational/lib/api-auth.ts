export function isValidIngestionKey(configuredKey: string | undefined, suppliedKey: string | null | undefined) {
  if (!configuredKey || !suppliedKey) return false;
  if (configuredKey.length !== suppliedKey.length) return false;
  let difference = 0;
  for (let index = 0; index < configuredKey.length; index += 1) {
    difference |= configuredKey.charCodeAt(index) ^ suppliedKey.charCodeAt(index);
  }
  return difference === 0;
}
