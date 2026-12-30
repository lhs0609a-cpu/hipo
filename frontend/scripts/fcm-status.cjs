// Only read the Firebase project identifier. Never export keys or account details.
const path = require('node:path');
const { createRequire } = require('node:module');

function classify(entries, projectId) {
  if (!Array.isArray(entries) || !projectId) return 'unknown';
  if (!entries.length) return 'missing';
  const ids = entries.map(item => item?.googleServiceAccountKeyForFcmV1?.projectIdentifier);
  if (ids.every(id => !id)) return 'missing';
  return ids.every(id => id === projectId) ? 'matched' : 'mismatch';
}

async function inspect(cli, config) {
  // The EAS CLI session interface can change. Fail closed on an incompatible CLI.
  const load = createRequire(path.resolve(cli));
  const Session = load('../build/user/SessionManager').default;
  const gql = load('graphql-tag');
  const session = new Session();
  const api = session.getGraphqlClient({
    accessToken: session.getAccessToken(), sessionSecret: session.getSessionSecret(),
  });
  const result = await api.query(gql`
    query HipoSender($appId: String!, $pkg: String!) {
      app { byId(appId: $appId) {
        androidAppCredentials(filter: {applicationIdentifier: $pkg}) {
          googleServiceAccountKeyForFcmV1 { projectIdentifier }
        }
      } }
    }`, {appId:config.extra.eas.projectId, pkg:config.android.package}).toPromise();
  if (result.error) return 'unknown';
  return classify(result.data?.app?.byId?.androidAppCredentials, config.extra.firebaseProjectId);
}
module.exports = { classify, inspect };
