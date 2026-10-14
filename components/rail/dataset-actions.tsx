"use client";

import { useState } from "react";
import { CreateCompanyForm, ScanUnscannedCompanies } from "../competitive-intelligence-actions";
import type { CiCompany, CiOrganisationCategory } from "../../lib/competitive-intelligence/types";
import { Modal } from "./interactive";
import { Button, buttonClass } from "./primitives";

export function DatasetActions({ category, companies, scannedCompanyIds }: {
  category: CiOrganisationCategory;
  companies: CiCompany[];
  scannedCompanyIds: string[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Add company</Button>
      <ScanUnscannedCompanies companies={companies} scannedCompanyIds={scannedCompanyIds} className={buttonClass("outlined")} />
      <Modal open={open} onClose={() => setOpen(false)} title="Add company">
        {open ? <CreateCompanyForm defaultCategory={category} onCancel={() => setOpen(false)} /> : null}
      </Modal>
    </>
  );
}
