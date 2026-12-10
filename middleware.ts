import { NextRequest, NextResponse } from 'next/server';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { checkRequest } = require('./src/auth');

// Optional auth (AGT-418). Off unless OUTPOST_AUTH_TOKEN is set; see src/auth.js.
export function middleware(request: NextRequest) {
  const { allow } = checkRequest({
    method: request.method,
    pathname: request.nextUrl.pathname,
    authorization: request.headers.get('authorization'),
  });
  if (allow) return NextResponse.next();
  return new NextResponse(null, {
    status: 401,
    headers: { 'WWW-Authenticate': 'Basic realm="Outpost", charset="UTF-8"' },
  });
}

export const config = {
  // Every page and API route; only build-time static assets are skipped.
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
