/** A link from a member's record names the member, so the next screen opens on them. */
export const clientFrom = (params: URLSearchParams) => {
  const id = params.get("member");
  return id ? { id, name: params.get("name") ?? "Member" } : null;
};
