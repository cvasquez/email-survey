import { createClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'
import { ensureOrg } from '@/lib/org'

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    await ensureOrg()
    const supabase = await createClient()

    // RLS ensures user can only access surveys and responses from their orgs
    const [{ data: survey, error: surveyError }, { data: responses, error }] = await Promise.all([
      supabase
        .from('surveys')
        .select('*')
        .eq('id', id)
        .single(),
      supabase
        .from('responses')
        .select('*')
        .eq('survey_id', id)
        .order('created_at', { ascending: false }),
    ])

    if (surveyError || !survey) {
      return NextResponse.json({ error: 'Survey not found' }, { status: 404 })
    }

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ survey, responses })
  } catch (error: any) {
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}
