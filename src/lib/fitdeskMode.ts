// The same staff screens are shown in the website admin's frame or in FitDesk's, depending on
// which door the person came through.
const KEY = "fitdesk";

export const enterFitdesk = () => sessionStorage.setItem(KEY, "1");
export const leaveFitdesk = () => sessionStorage.removeItem(KEY);

export function inFitdesk(path: string) {
  if (path === "/admin/fitdesk") enterFitdesk();
  // The website dashboard is always the website's.
  else if (path === "/admin") leaveFitdesk();
  return sessionStorage.getItem(KEY) === "1";
}
