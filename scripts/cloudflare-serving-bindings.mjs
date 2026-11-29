// Cloudflare control-plane evidence only. Do not return binding contents beyond callers.
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export async function readStableServing(read, script) {
  const current = async () => {
    const list = await read(script + '/deployments?per_page=1');
    const d = list?.deployments?.[0];
    const v = d?.versions?.[0];
    if (!uuid.test(d?.id ?? '') || d?.versions?.length !== 1 ||
        !uuid.test(v?.version_id ?? '') || v.percentage !== 100) {
      throw Error('single_serving_version_unverified');
    }
    return { deploymentId: d.id, versionId: v.version_id };
  };
  const initial = await current();
  const version = await read(script + '/versions/' + initial.versionId);
  if (version?.id !== initial.versionId || !Array.isArray(version?.resources?.bindings)) {
    throw Error('version_bindings_unverified');
  }
  const after = await current();
  if (after.deploymentId !== initial.deploymentId || after.versionId !== initial.versionId) {
    throw Error('serving_deployment_changed');
  }
  return { ...initial, bindings: version.resources.bindings };
}
