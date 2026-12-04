export type OrganizationBackfillPartner = {
  id: number;
  partnerCode: string | null;
  companyName: string;
  organizationId: number | null;
};

export type OrganizationBackfillRecord = {
  id: number;
  organizationCode: string;
};

export type OrganizationBackfillEntry = {
  partnerId: number;
  partnerName: string;
  organizationCode: string;
  organizationId: number | null;
  action: "already_linked" | "link_existing" | "create_and_link";
  status: "ready" | "already_linked" | "conflict";
  reason?: string;
};

export function buildOrganizationBackfillPlan(
  partners: OrganizationBackfillPartner[],
  organizations: OrganizationBackfillRecord[],
): OrganizationBackfillEntry[] {
  const organizationsByCode = new Map(organizations.map((organization) => [organization.organizationCode, organization]));
  const organizationsById = new Map(organizations.map((organization) => [organization.id, organization]));
  const partnerIdsByCode = new Map<string, number[]>();
  const partnerIdsByOrganizationId = new Map<number, number[]>();

  for (const partner of partners) {
    const code = partner.partnerCode?.trim() || `PARTNER-${partner.id}`;
    partnerIdsByCode.set(code, [...(partnerIdsByCode.get(code) ?? []), partner.id]);
    if (partner.organizationId !== null) {
      partnerIdsByOrganizationId.set(
        partner.organizationId,
        [...(partnerIdsByOrganizationId.get(partner.organizationId) ?? []), partner.id],
      );
    }
  }

  return partners.map((partner) => {
    const organizationCode = partner.partnerCode?.trim() || `PARTNER-${partner.id}`;
    const duplicatedPartnerCode = (partnerIdsByCode.get(organizationCode)?.length ?? 0) > 1;
    if (duplicatedPartnerCode) {
      return {
        partnerId: partner.id,
        partnerName: partner.companyName,
        organizationCode,
        organizationId: null,
        action: "create_and_link",
        status: "conflict",
        reason: "Mã đối tác bị trùng giữa nhiều hồ sơ.",
      };
    }

    if (partner.organizationId !== null) {
      const linkedOrganization = organizationsById.get(partner.organizationId);
      if (!linkedOrganization) {
        return {
          partnerId: partner.id,
          partnerName: partner.companyName,
          organizationCode,
          organizationId: partner.organizationId,
          action: "already_linked",
          status: "conflict",
          reason: "Đối tác đang trỏ đến tổ chức không có trong danh sách.",
        };
      }
      if (linkedOrganization.organizationCode !== organizationCode) {
        return {
          partnerId: partner.id,
          partnerName: partner.companyName,
          organizationCode,
          organizationId: linkedOrganization.id,
          action: "already_linked",
          status: "conflict",
          reason: `Đối tác đang liên kết với mã ${linkedOrganization.organizationCode}, khác mã dự kiến.`,
        };
      }
      return {
        partnerId: partner.id,
        partnerName: partner.companyName,
        organizationCode,
        organizationId: linkedOrganization.id,
        action: "already_linked",
        status: "already_linked",
      };
    }

    const existingOrganization = organizationsByCode.get(organizationCode);
    if (existingOrganization) {
      const existingClaim = partnerIdsByOrganizationId.get(existingOrganization.id)?.find((id) => id !== partner.id);
      if (existingClaim !== undefined) {
        return {
          partnerId: partner.id,
          partnerName: partner.companyName,
          organizationCode,
          organizationId: existingOrganization.id,
          action: "link_existing",
          status: "conflict",
          reason: `Tổ chức này đã được liên kết với đối tác #${existingClaim}; một tổ chức chỉ liên kết với một đối tác.`,
        };
      }
      return {
        partnerId: partner.id,
        partnerName: partner.companyName,
        organizationCode,
        organizationId: existingOrganization.id,
        action: "link_existing",
        status: "ready",
      };
    }

    return {
      partnerId: partner.id,
      partnerName: partner.companyName,
      organizationCode,
      organizationId: null,
      action: "create_and_link",
      status: "ready",
    };
  });
}
