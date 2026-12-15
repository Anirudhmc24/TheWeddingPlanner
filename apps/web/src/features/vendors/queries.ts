import { getSupabase } from '@/lib/supabase';
import type { Database, TablesInsert, TablesUpdate } from '@/types/database';

type Tables = Database['public']['Tables'];
export type VendorRow = Tables['vendors']['Row'];
export type VendorCategoryRow = Tables['vendor_categories']['Row'];
export type VendorContactRow = Tables['vendor_contacts']['Row'];
export type VendorPortfolioRow = Tables['vendor_portfolio']['Row'];
export type ProjectVendorRow = Tables['project_vendors']['Row'];
export type PriceHistoryRow = Tables['vendor_price_history']['Row'];
export type EngagementStatus = Database['public']['Enums']['vendor_engagement_status'];

export const ENGAGEMENT_STATUSES: readonly EngagementStatus[] = ['shortlisted', 'negotiating', 'booked', 'dropped'];

export type VendorListItem = VendorRow & { vendor_categories: { name: string } | null };
export type ProjectVendorItem = ProjectVendorRow & { vendors: VendorListItem | null };

export const PORTFOLIO_BUCKET = 'hq-files';
const SIGNED_URL_SECONDS = 15 * 60;

export async function listCategories(orgId: string): Promise<VendorCategoryRow[]> {
  const { data, error } = await getSupabase('hq')
    .from('vendor_categories')
    .select('*')
    .eq('org_id', orgId)
    .order('sort')
    .order('name');
  if (error) throw error;
  return data;
}

/** Org-wide directory. Clients only receive vendors linked to their project (RLS). */
export async function listVendors(orgId: string, includeArchived: boolean): Promise<VendorListItem[]> {
  let query = getSupabase('hq')
    .from('vendors')
    .select('*, vendor_categories(name)')
    .eq('org_id', orgId)
    .order('name');
  if (!includeArchived) query = query.eq('is_archived', false);
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

export interface VendorDetail {
  vendor: VendorListItem;
  contacts: VendorContactRow[];
  portfolio: VendorPortfolioRow[];
}

export async function getVendorDetail(vendorId: string): Promise<VendorDetail | null> {
  const supabase = getSupabase('hq');
  const [vendor, contacts, portfolio] = await Promise.all([
    supabase.from('vendors').select('*, vendor_categories(name)').eq('id', vendorId).maybeSingle(),
    supabase.from('vendor_contacts').select('*').eq('vendor_id', vendorId).order('created_at'),
    supabase.from('vendor_portfolio').select('*').eq('vendor_id', vendorId).order('sort').order('created_at'),
  ]);
  if (vendor.error) throw vendor.error;
  if (contacts.error) throw contacts.error;
  if (portfolio.error) throw portfolio.error;
  if (!vendor.data) return null;
  return { vendor: vendor.data, contacts: contacts.data, portfolio: portfolio.data };
}

export async function createVendor(input: TablesInsert<'vendors'>): Promise<VendorRow> {
  const { data, error } = await getSupabase('hq').from('vendors').insert(input).select('*').single();
  if (error) throw error;
  return data;
}

export async function updateVendor(vendorId: string, patch: TablesUpdate<'vendors'>): Promise<void> {
  const { error } = await getSupabase('hq').from('vendors').update(patch).eq('id', vendorId);
  if (error) throw error;
}

export async function addContact(input: TablesInsert<'vendor_contacts'>): Promise<void> {
  const { error } = await getSupabase('hq').from('vendor_contacts').insert(input);
  if (error) throw error;
}

export async function deleteContact(contactId: string): Promise<void> {
  const { error } = await getSupabase('hq').from('vendor_contacts').delete().eq('id', contactId);
  if (error) throw error;
}

function extensionOf(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return /^[a-z0-9]{1,5}$/.test(ext) ? ext : 'bin';
}

/** hq-files/{org}/_org/vendors/{vendor}/{uuid}.{ext} — org-internal area (ARCHITECTURE §4.5). */
export function portfolioPath(orgId: string, vendorId: string, fileName: string): string {
  return `${orgId}/_org/vendors/${vendorId}/${crypto.randomUUID()}.${extensionOf(fileName)}`;
}

export async function uploadPortfolioItem(
  orgId: string,
  vendorId: string,
  file: File,
  caption: string | null,
): Promise<void> {
  const supabase = getSupabase('hq');
  const path = portfolioPath(orgId, vendorId, file.name);
  const upload = await supabase.storage.from(PORTFOLIO_BUCKET).upload(path, file, { contentType: file.type });
  if (upload.error) throw upload.error;
  const { error } = await supabase
    .from('vendor_portfolio')
    .insert({ org_id: orgId, vendor_id: vendorId, storage_path: path, caption });
  if (error) {
    await supabase.storage.from(PORTFOLIO_BUCKET).remove([path]); // don't orphan the file
    throw error;
  }
}

export async function deletePortfolioItem(item: VendorPortfolioRow): Promise<void> {
  const supabase = getSupabase('hq');
  const { error } = await supabase.from('vendor_portfolio').delete().eq('id', item.id);
  if (error) throw error;
  await supabase.storage.from(PORTFOLIO_BUCKET).remove([item.storage_path]);
}

/** 15-minute signed URLs keyed by storage path; paths that fail to sign are omitted. */
export async function signPortfolio(paths: readonly string[]): Promise<Record<string, string>> {
  if (paths.length === 0) return {};
  const { data, error } = await getSupabase('hq')
    .storage.from(PORTFOLIO_BUCKET)
    .createSignedUrls([...paths], SIGNED_URL_SECONDS);
  if (error) throw error;
  const urls: Record<string, string> = {};
  for (const entry of data) {
    if (entry.path && entry.signedUrl) urls[entry.path] = entry.signedUrl;
  }
  return urls;
}

export async function listProjectVendors(projectId: string): Promise<ProjectVendorItem[]> {
  const { data, error } = await getSupabase('hq')
    .from('project_vendors')
    .select('*, vendors(*, vendor_categories(name))')
    .eq('project_id', projectId)
    .order('created_at');
  if (error) throw error;
  return data;
}

export async function linkVendorToProject(projectId: string, vendorId: string): Promise<void> {
  const { error } = await getSupabase('hq')
    .from('project_vendors')
    .upsert({ project_id: projectId, vendor_id: vendorId }, { onConflict: 'project_id,vendor_id', ignoreDuplicates: true });
  if (error) throw error;
}

export async function setEngagement(id: string, status: EngagementStatus): Promise<void> {
  const { error } = await getSupabase('hq').from('project_vendors').update({ status }).eq('id', id);
  if (error) throw error;
}

/** INTERNAL ONLY: vendor_price_history holds vendor_cost. Callers must gate on canSeeCosts(). */
export async function listPriceHistory(vendorId: string, enabled: boolean): Promise<PriceHistoryRow[]> {
  if (!enabled) return [];
  const { data, error } = await getSupabase('hq')
    .from('vendor_price_history')
    .select('*')
    .eq('vendor_id', vendorId)
    .order('observed_on', { ascending: false })
    .limit(100);
  if (error) throw error;
  return data;
}
