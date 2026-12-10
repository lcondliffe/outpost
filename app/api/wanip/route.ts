import { NextRequest, NextResponse } from 'next/server';
import db from '@/src/storage/database';
import { parseLimit } from '@/src/api-params';
import { getConfig } from '@/src/config';

export async function GET(request: NextRequest) {
  const parsedLimit = parseLimit(request.nextUrl.searchParams, { fallback: 50, max: 500 });
  if (parsedLimit.error !== undefined) {
    return NextResponse.json({ error: parsedLimit.error }, { status: 400 });
  }
  const { limit } = parsedLimit;

  try {
    return NextResponse.json({
      enabled: Boolean(getConfig().monitors.wanIp?.enabled),
      changes: db.getWanIpChanges(limit),
    });
  } catch (error) {
    console.error('Error fetching WAN IP changes:', error);
    return NextResponse.json({ error: 'Failed to fetch WAN IP changes' }, { status: 500 });
  }
}
