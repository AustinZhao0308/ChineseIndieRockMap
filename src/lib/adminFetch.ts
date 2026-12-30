function askPassword() {
  return new Promise<string>((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className =
      "m-auto bg-zinc-900 text-white rounded-2xl p-6 backdrop:bg-black/60";
    dialog.innerHTML = `<form method="dialog" class="grid gap-4"><label>请再次确认管理员密码
 <input type="password" autocomplete="current-password" required autofocus class="block mt-2 p-2 rounded bg-black/50 border border-white/20"></label>
 <div class="flex justify-end gap-5"><button type="submit" value="ok" class="text-orange-300">确认</button><button formnovalidate value="cancel">取消</button></div></form>`;
    document.body.append(dialog);
    dialog.onclose = () => {
      resolve(
        dialog.returnValue === "ok" ? dialog.querySelector("input")!.value : "",
      );
      dialog.remove();
    };
    dialog.showModal();
  });
}
export async function adminFetch(url: string, init: RequestInit) {
  const response = await fetch(url, init);
  if (response.status !== 428) return response;
  const password = await askPassword();
  if (!password) return response;
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json");
  const check = await fetch("/api/session/confirm", {
    method: "POST",
    headers,
    body: JSON.stringify({ password }),
  });
  return check.ok ? fetch(url, init) : check;
}
