# Industry governance discovery model

Validated on 14 August 2026 against current official public pages for XBRL Europe and ESMA. These organisations are research examples only; neither is seeded and neither has organisation-specific code.

## Findings that shape the generic model

- XBRL Europe describes itself as an international not-for-profit association established under Belgian law and affiliated with XBRL International. Its structure includes jurisdictions and other public/private members, plus working groups and task forces. Useful monitoring locations include its official news, member, and events pages.
- ESMA describes itself as the EU financial-markets regulator and supervisor. Its structure includes a Board of Supervisors, a Management Board, relationships with EU supervisory bodies and national competent authorities. Useful monitoring locations include press releases, ESMA News, its document library, consultations, technical standards and schemas, and its newsletter.
- The two examples do not share one hierarchy. Relationships therefore use a generic, sourced edge with `relationshipType`, related entity, official/source URLs, check date, verification state, and optional confidence.
- Update locations are stored independently from relationships with a generic source type. Discovery prioritises visible labels and paths for news, publications, standards/guidance, consultations, regulatory updates, events/deadlines, libraries, newsletters, schemas, and other machine-readable artifacts.
- Canonical name, organisation type, and legal form are distinct concepts. Market Signals stores the user-facing canonical name and a flexible organisation type; existing legal-entity/profile fields remain available for later enrichment.
- A missing RSS feed or API is an evidence gap, not evidence that none exists. Normal page collections remain first-class monitoring sources.

## Official research sources

### XBRL Europe

- [Homepage](https://www.xbrleurope.org)
- [Frequently asked questions / legal status](https://www.xbrleurope.org?page_id=165)
- [Members](https://www.xbrleurope.org?page_id=158)
- [Upcoming events](https://www.xbrleurope.org?page_id=163)
- [News](https://www.xbrleurope.org?p=170)

### ESMA

- [About ESMA](https://www.esma.europa.eu/about-esma)
- [Governance structure](https://www.esma.europa.eu/about-esma/governance-structure)
- [Press releases](https://www.esma.europa.eu/press-news/press-releases)
- [ESMA News](https://www.esma.europa.eu/press-news/esma-news)
- [ESMA Library](https://www.esma.europa.eu/databases-library/esma-library)
- [Consultation example](https://www.esma.europa.eu/press-news/esma-news/esma-consults-simplifying-eu-taxonomy-disclosure-framework)
- [Technical schema example](https://www.esma.europa.eu/document/transaction-reporting-xml-schema-110)
- [Newsletter](https://www.esma.europa.eu/form/newsletter)

## Implementation boundary

Recognition remains provider-isolated and uses fixtures in tests. A quick lookup identifies and validates an organisation; a full monitoring scan separately collects immutable evidence. Industry-governance scans add category-specific discovery topics and include confirmed official update locations, while still using the existing evidence, provenance, classification, scan, and review pipelines.
