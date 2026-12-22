import url from 'url';
import registryUrl from 'registry-url';
import registryAuthToken from 'registry-auth-token';
import request from 'superagent';
import { sendError } from './errors';
import { route } from './validation';

const pkgName = 'cncjs';

export const getLatestVersion = route({}, (req, res) => {
  const scope = pkgName.split('/')[0];
  const regUrl = registryUrl(scope);
  const pkgUrl = url.resolve(regUrl, encodeURIComponent(pkgName).replace(/^%40/, '@'));
  const authInfo = registryAuthToken(regUrl);
  const headers = {};

  if (authInfo) {
    headers.Authorization = `${authInfo.type} ${authInfo.token}`;
  }

  request
    .get(pkgUrl)
    .set(headers)
    .end((err, _res) => {
      if (err) {
        // The registry is the failing party, not this server
        sendError(res, 502, 'EUPSTREAM', `Failed to connect to ${pkgUrl}: code=${err.code}`);
        return;
      }

      // superagent >= 4 defines `body` on the prototype, so spreading the response would drop it
      const data = { ...(_res && _res.body) };
      data.time = data.time || {};
      data['dist-tags'] = data['dist-tags'] || {};
      data.versions = data.versions || {};

      const latest = data['dist-tags'].latest;
      const time = data.time[latest];
      const {
        name,
        version,
        description,
        homepage
      } = { ...data.versions[latest] };

      res.send({ time, name, version, description, homepage });
    });
});
