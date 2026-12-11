import { NextRequest, NextResponse } from 'next/server';
import db from '@/src/storage/database';
import { parseRange, parseBucket } from '@/src/api-params';

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const range = parseRange(searchParams);
  if (range.error !== undefined) {
    return NextResponse.json({ error: range.error }, { status: 400 });
  }
  const { start, end } = range;
  const target = searchParams.get('target');
  const parsedBucket = parseBucket(searchParams, db.pickBucketMs(start, end));
  if (parsedBucket.error !== undefined) {
    return NextResponse.json({ error: parsedBucket.error }, { status: 400 });
  }
  const { bucket } = parsedBucket;

  try {
    const results = target
      ? db.getPingResultsByTarget(start, end, target, bucket)
      : db.getPingResults(start, end, bucket);
    return NextResponse.json(results);
  } catch (error) {
    console.error('Error fetching ping results:', error);
    return NextResponse.json({ error: 'Failed to fetch ping results' }, { status: 500 });
  }
}
