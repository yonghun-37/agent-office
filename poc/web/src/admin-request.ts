export function adminRequest(path: string, init: RequestInit) {
  const headers = new Headers(init.headers);
  const token = sessionStorage.getItem('agent-office:admin-token');
  if (token) headers.set('X-Admin-Token', token);
  return fetch(path, {...init, headers, redirect: 'error', credentials: 'same-origin'});
}
