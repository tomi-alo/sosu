export function cleanTitle(title: string) {
  // export = other files may use it; title: string = text goes in
  // delete only a guest-artist bracket: ( or [ , then "feat." or "featuring", up to the closing bracket
  return title.replace(/\s*[(\[](feat\.|featuring)[^)\]]*[)\]]/gi, ""); // g = remove EVERY match, not just the first; i = ignore capitals
}
