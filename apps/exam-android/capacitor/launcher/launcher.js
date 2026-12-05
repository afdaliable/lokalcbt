const form = document.querySelector("#server-form");
const input = document.querySelector("#server");
const problem = document.querySelector("#problem");
const launcher = () => window.Capacitor.Plugins.ExamLauncher;

input.value = localStorage.getItem("server") ?? "";
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  problem.textContent = "";
  try {
    const { address } = await launcher().open({ address: input.value });
    localStorage.setItem("server", address);
    input.value = address;
  } catch (error) {
    problem.textContent = error.message;
  }
});

document.querySelector("#scan").addEventListener("click", async () => {
  problem.textContent = "";
  try {
    const { address } = await launcher().scan();
    if (address) input.value = address;
  } catch (error) {
    problem.textContent = error.message;
  }
});
