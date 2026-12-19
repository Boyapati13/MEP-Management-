import { randomUUID } from 'node:crypto';

type Request = { path: string; method?: string; body?: any; token?: string | null };

// Suite fixtures specify the password they will use after onboarding.
// Go through the same temporary-password exchange as a real user.
export function provisionFixtures<T extends Request, R extends { status: number; body: any }>(
  send: (options: T) => Promise<R>,
) {
  return async (options: T): Promise<R> => {
    const { path, method, body } = options;
    if (path !== '/api/users' || method !== 'POST' || !body?.password || body.status === 'Inactive') {
      return send(options);
    }
    const password = randomUUID();
    const result = await send({ ...options, body: { ...body, password } });
    if (result.status !== 201) return result;
    const login = await send({ path: '/api/login', method: 'POST', body: { username: body.username, password } } as T);
    if (!login.body.must_change_password) throw Error('Expected first login challenge');
    const changed = await send({
      path: '/api/me/password', method: 'PUT', token: login.body.token,
      body: { current_password: password, new_password: body.password },
    } as T);
    if (changed.status !== 200) throw Error('Failed to activate fixture ' + body.username);
    await send({ path: '/api/logout', method: 'POST', token: login.body.token } as T);
    return result;
  };
}
