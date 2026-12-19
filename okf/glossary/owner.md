---
type: Glossary
title: owner
description: "A package-name glob on a family whose regular dependency edges into the family's members are pinned by a generated `<owner>><member>:prod` override; it leaves the owner's peer ranges alone."
status: draft
resource: ../../package/src/plugin/families.ts
generated:
  by: okfit/claude-code
  at: 2026-12-19T04:07:09Z
sources:
  - id: families
    resource: ../../package/src/plugin/families.ts
  - id: install-test
    resource: ../../package/__test__/integration/families-install.int.test.ts
x-okfit-integrity:
  generated:
    body: 3e840c3b4244fb8b
---

# owner

An owner is one glob in a [family](family.md)'s `owners` list, such as
`@effected/*`. It does not mean a package's maintainer or a code owner, and
it has nothing to do with which command "owns" an entry (`upgrade` npm
entries, `sync` workspace ones).

For each owner and each member, the build emits one pnpm override,
`"<owner>><member>:prod": "<member's exact version>"`, written with the glob as
authored (pnpm 12.24 accepts a glob parent selector: `ow*` pins `own` and
leaves `other`).[^families][^install-test] It pins the
edges from packages matching the owner into the member, and nothing else:

- **Regular dependencies only.** The `:prod` suffix keeps the override off the
  owner's declared peer range, which an untyped key would rewrite. A member an
  owner reaches through a peer is fixed by the consumer's own
  `catalog:<name>` dependency, which a family member's exact version already
  pins.[^install-test] A member the owner lists under `optionalDependencies`
  or `devDependencies` is not pinned.
- **Never graph-wide.** A package that matches no owner keeps its own
  resolution of the member, so a graph may hold two copies.

The owner side carries no version, so it follows whatever version `sync`
moves the owner to. An authored untyped or `:prod` key with the same
parent and target replaces the generated one; an authored untyped key with a
different range on either side makes the generated key untyped. A consumer's
key at install follows the same rule. See
[catalog families](../decisions/catalog-families.md).

[^families]: `package/src/plugin/families.ts`
[^install-test]: `package/__test__/integration/families-install.int.test.ts`
