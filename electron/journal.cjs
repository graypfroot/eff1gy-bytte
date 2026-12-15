// a trade writes two saves, so before anything is written the journal holds what both were and are about to become.
// this works out what a cut-off trade still needs from what each file holds now. plain js so the app and the tests share it

const stateOf = (side, read, hash) => {
  if (!side?.path) return "unknown";
  const now = read(side.path);
  if (!now) return "unknown";
  const h = hash(now);
  return h === side.afterHash ? "after" : h === side.beforeHash ? "before" : "changed";
};

// both written or neither is fine. one written means finish the other, the journal still has what it should become.
// anything else changed one of them since, so both get left alone and the person gets told
function recoverFiles(entry, { read, write, hash }) {
  const a = stateOf(entry.a, read, hash);
  const b = stateOf(entry.b, read, hash);
  if (a === "after" && b === "after") return { result: "done" };
  if (a === "before" && b === "before") return { result: "nothing" };
  if (a === "after" && b === "before") {
    write(entry.b.path, Buffer.from(entry.b.after, "base64"));
    return { result: "finished", name: entry.b.name };
  }
  if (a === "before" && b === "after") {
    write(entry.a.path, Buffer.from(entry.a.after, "base64"));
    return { result: "finished", name: entry.a.name };
  }
  return { result: "stuck", names: [entry.a?.name, entry.b?.name] };
}

module.exports = { stateOf, recoverFiles };
