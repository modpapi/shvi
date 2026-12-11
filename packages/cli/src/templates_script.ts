// Script projects for `shvi new`: Lua, JavaScript and C#. No CMake: the engine's script runtimes run them from
// <shvi>\scripts. The examples use the GTA V-style syntax of rage.tools (docs/SCRIPTING.md).
import type { FileMap } from "./templates";
import type { Manifest } from "./project";

export const pascal = (id: string) => id.split("_").filter(Boolean).map((p) => p[0].toUpperCase() + p.slice(1)).join("") || "Mod";

export function scriptFiles(m: Manifest): FileMap {
  const files: FileMap = {};
  files["shvi.json"] = JSON.stringify(m, null, 2) + "\n";
  files[".gitignore"] = m.language === "csharp" ? "bin/\nobj/\nbuild/\ndist/\n.vs/\n*.user\n" : "dist/\n";
  files["README.md"] = readme(m);
  if (m.language === "lua") files[`scripts/${m.id}.lua`] = lua(m);
  else if (m.language === "js") files[`scripts/${m.id}.js`] = js(m);
  else {
    files[`${pascal(m.id)}.csproj`] = csproj(m);
    files[`src/${pascal(m.id)}.cs`] = csharp(m);
  }
  return files;
}

const spawn = (m: Manifest) => m.template === "spawn";

function lua(m: Manifest): string {
  if (!spawn(m))
    return `-- ${m.name} ${m.version}: a ScriptHook VI Lua script (Lua 5.5). Saving the file reloads it in the game.
print("${m.id}: hello from Lua, game build " .. GetGameBuild())

while true do
    Wait(5000)
    print("${m.id}: still running")
end
`;
  return `-- ${m.name} ${m.version}: spawns a ped next to the player (the rage.tools example). F6 deletes it.
local model = joaat("a_f_x_aa_activewear_casual_mixed_low_00")      -- 0xE674C64F
RequestModel(model)
while not HasModelLoaded(model) do Wait(0) end

local x, y, z = GetEntityCoords(PlayerPedId(), true)               -- a Vector3 result is three numbers
local ped = CreatePed(5, model, x + 2.0, y, z, 90.0, true, false)
Notify("${m.id}: spawned ped " .. ped)

OnKeyDown(0x75, function() DeleteEntity(ped) end)                   -- F6
`;
}

function js(m: Manifest): string {
  if (!spawn(m))
    return `// ${m.name} ${m.version}: a ScriptHook VI JavaScript (QuickJS-ng, ES2023+, top-level await). Saving the file reloads it.
print('${m.id}: hello from JavaScript, game build', GetGameBuild());

for (;;) {
  await Delay(5000);
  print('${m.id}: still running');
}
`;
  return `// ${m.name} ${m.version}: spawns a ped next to the player (the rage.tools example). F6 deletes it.
const model = GetHashKey('a_f_x_aa_activewear_casual_mixed_low_00'); // 0xE674C64F
RequestModel(model);
while (!HasModelLoaded(model)) await Delay(0);

const [x, y, z] = GetEntityCoords(PlayerPedId(), true);               // a Vector3 result is an array
const ped = CreatePed(5, model, x + 2.0, y, z, 90.0, true, false);
Notify(\`${m.id}: spawned ped \${ped}\`);

OnKeyDown(0x75, () => DeleteEntity(ped));                              // F6
`;
}

function csproj(m: Manifest): string {
  return `<Project Sdk="Microsoft.NET.Sdk">

  <!-- ${m.name}: a ScriptHook VI C# script. \`shvi build\` passes ShviNet (the path of ScriptHookVI.Net.dll);
       plain \`dotnet build -p:ShviNet=<path>\` works too. The DLL is a reference only: the engine already has it. -->
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <Nullable>enable</Nullable>
    <AssemblyName>${pascal(m.id)}</AssemblyName>
    <Version>${m.version.split(/[-+]/)[0]}</Version>
    <EnableDynamicLoading>true</EnableDynamicLoading>
    <SatelliteResourceLanguages>en</SatelliteResourceLanguages>
  </PropertyGroup>

  <ItemGroup>
    <Reference Include="ScriptHookVI.Net">
      <HintPath>$(ShviNet)</HintPath>
      <Private>false</Private>
    </Reference>
  </ItemGroup>

</Project>
`;
}

function csharp(m: Manifest): string {
  const cls = pascal(m.id);
  if (!spawn(m))
    return `using ScriptHookVI.Net;

// ${m.name} ${m.version}: a ScriptHook VI C# script. Subscribe to Tick / KeyDown in the constructor,
// or override Run() and call Wait(ms). Rebuild and copy the DLL: the engine reloads it.
public class ${cls} : Script
{
    public ${cls}()
    {
        Interval = 5000;
        Tick += (_, _) => Log("${m.id}: still running");
    }
}
`;
  return `using ScriptHookVI.Net;

// ${m.name} ${m.version}: spawns a ped next to the player (the rage.tools example). F6 deletes it.
public class ${cls} : Script
{
    private int _ped;

    public ${cls}()
    {
        KeyDown += (_, e) => { if (e.KeyCode == Keys.F6 && _ped != 0) API.DeleteEntity(ref _ped); };
    }

    protected override void Run()
    {
        uint model = (uint)API.GetHashKey("a_f_x_aa_activewear_casual_mixed_low_00"); // 0xE674C64F
        API.RequestModel(model);
        while (!API.HasModelLoaded(model)) Wait(0);

        Vector3 p = API.GetEntityCoords(API.PlayerPedId(), true);
        _ped = API.CreatePed(5, model, p.X + 2f, p.Y, p.Z, 90f, true, false);
        API.Notify($"${m.id}: spawned ped {_ped}");
        base.Run(); // the default loop: Tick / KeyDown / Interval events until the script stops
    }
}
`;
}

function readme(m: Manifest): string {
  const tech = m.language === "lua" ? "Lua 5.5" : m.language === "js" ? "JavaScript (QuickJS-ng)" : "C# (.NET 10)";
  return `# ${m.name}

${m.description || "A ScriptHook VI script for GTA VI story mode."}

Technology: ${tech}. PC only: PS5 mods are native plugins (C / C++); scripts do not run there.

## Run

\`\`\`sh
shvi deploy pc             # copies ${m.language === "csharp" ? "the built DLL" : `scripts/${m.id}.${m.language}`} into <shvi>/scripts of the engine you installed
shvi build                 # ${m.language === "csharp" ? "dotnet build into build/" + m.id : "nothing to compile: a script is its source"}
shvi package               # dist/${m.id}-${m.version}-pc.zip, ready to share
\`\`\`

The engine must have the ${tech.split(" ")[0]} runtime installed (\`shvi install\`, "Lua scripts" / "JavaScript scripts" / ".NET scripts").
It starts, reloads on save and stops scripts by itself: no game restart. Log: \`<shvi>/shvi.log\`.

Reference: docs/SCRIPTING.md in the ScriptHook VI repository (natives, handles, models, \`CreatePed\`).
Story mode and offline only.
`;
}
