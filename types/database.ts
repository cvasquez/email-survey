export type Organization = {
  id: string
  created_at: string
  name: string
  created_by: string | null
}

export type OrganizationMember = {
  id: string
  created_at: string
  organization_id: string
  user_id: string
  role: 'owner' | 'member'
  invited_email: string | null
}

export type OrganizationInvite = {
  id: string
  created_at: string
  organization_id: string
  email: string
  invited_by: string | null
  role: 'owner' | 'member'
}

export type Survey = {
  id: string
  created_at: string
  updated_at: string
  user_id: string
  organization_id: string
  title: string
  require_name: boolean
  unique_link_id: string
  is_active: boolean
  created_by_email: string | null
  question: string | null
  answer_options: string[]
}

export type Response = {
  id: string
  created_at: string
  survey_id: string
  answer_value: string
  free_response: string
  respondent_name: string | null
  hash_md5: string | null
  ip_address: string | null
  user_agent: string | null
  location: string | null
  is_suspected_bot: boolean
}

export type CreateSurveyInput = {
  title: string
  require_name: boolean
  question?: string
  answer_options?: string[]
}

export type CreateResponseInput = {
  survey_id: string
  answer_value: string
  free_response: string
  respondent_name?: string
  hash_md5?: string
}

export type ReferralSyncState = {
  phase: 'conversions' | 'match' | 'push' | 'codes'
  offset: number
  /** Place in the check that every subscriber has a share code. Unset when it isn't due. */
  codes_offset?: number
  since: string
  started_at: string
  run?: Pick<
    ReferralSyncRun,
    'id' | 'trigger' | 'subscribers_checked' | 'referrals_found' | 'counts_updated' | 'referrers_not_found' | 'links_added'
  >
}

export type ReferralSyncRun = {
  id: string
  program_id: string
  started_at: string
  updated_at: string
  trigger: 'manual' | 'scheduled'
  status: 'done' | 'partial'
  subscribers_checked: number
  referrals_found: number
  counts_updated: number
  referrers_not_found: number
  links_added: number
  error: string | null
}

export type ReferralProgram = {
  id: string
  created_at: string
  organization_id: string
  name: string
  link_id: string
  destination_url: string
  is_active: boolean
  provider: 'pixel' | 'aweber'
  aweber_list_id: string | null
  aweber_ref_field: string | null
  aweber_count_field: string | null
  aweber_share_field: string
  codes_checked_at: string | null
  last_synced_at: string | null
  sync_locked_at: string | null
  sync_state: ReferralSyncState | null
  sync_error: string | null
}

export type Referrer = {
  id: string
  created_at: string
  program_id: string
  external_id: string
  share_code: string
  signup_code: string | null
  click_count: number
  conversion_count: number
  synced_count: number
  needs_sync: boolean
  email: string | null
  aweber_subscriber_link: string | null
  aweber_lookup_failed_at: string | null
}
