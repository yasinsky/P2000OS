import { ButtonLink, EmptyState, PageHeader } from "./primitives";

// A rail view whose content has not been migrated yet. It shows no data;
// it points to where the same capability lives today.
export function TransitionalView({ title, description, replaces }: {
  title: string;
  description: string;
  replaces: { href: string; label: string }[];
}) {
  return (
    <>
      <PageHeader title={title} description={description} />
      <EmptyState title={`${title} is being rebuilt`} description="Until it moves here, this capability is available in its current location.">
        {replaces.map((link) => <ButtonLink key={link.href} href={link.href}>{link.label}</ButtonLink>)}
      </EmptyState>
    </>
  );
}
