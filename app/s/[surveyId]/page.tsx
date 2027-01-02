import { createAdminClient } from '@/lib/supabase/admin'
import { SurveyForm, type PublicSurvey } from './survey-form'

type Props = {
  params: Promise<{ surveyId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) || ''

export default async function SurveyResponsePage({ params, searchParams }: Props) {
  const [{ surveyId }, query] = await Promise.all([params, searchParams])

  // RLS has no public access to surveys. Everything selected here is sent to the visitor.
  const { data: survey } = await createAdminClient()
    .from('surveys')
    .select('id, question, require_name')
    .eq('unique_link_id', surveyId)
    .eq('is_active', true)
    .maybeSingle<PublicSurvey>()

  if (!survey) {
    return (
      <div className="min-h-screen flex items-start sm:items-center justify-center bg-white pt-8 sm:pt-0">
        <div className="max-w-md w-full px-6">
          <div className="border border-slate-200 rounded-xl shadow-sm p-8">
            <h1 className="text-2xl font-bold mb-4 text-[#EF4444]">Survey Not Found</h1>
            <p className="text-gray-600">Survey not found</p>
          </div>
        </div>
      </div>
    )
  }

  // Opening the page doesn't record anything; the form does, from the browser
  return <SurveyForm survey={survey} answerValue={first(query.answer)} hashMd5={first(query.hash_md5)} />
}
