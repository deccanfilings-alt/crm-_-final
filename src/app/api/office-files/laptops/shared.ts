// What approving (or taking back) a computer writes to workspace_devices.
export function approvalChange(approved: boolean, byUserId: string) {
  return approved
    ? { office_files_approved_at: new Date().toISOString(), office_files_approved_by: byUserId }
    : { office_files_approved_at: null, office_files_approved_by: null }
}
