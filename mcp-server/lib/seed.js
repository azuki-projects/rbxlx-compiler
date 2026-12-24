'use strict';

const storage = require('./storage');
const { executeTool } = require('./tools');

/**
 * Seeds a single realistic starter Roblox project ("Obby Starter Arena") on first boot
 * when storage is empty, constructed through the real MCP tool pipeline so it can be
 * explored, validated, edited, compiled, downloaded, or deleted right away.
 */
async function ensureSeedProject(context = {}) {
  const existing = storage.listProjects();
  if (existing.length > 0) return null;

  const projectId = 'obby-starter-arena';
  await executeTool(
    'project_create',
    {
      project_name: 'Obby Starter Arena',
      project_id: projectId,
      description: 'Sample Roblox obstacle course place with checkpoints, coin pickups, a StarterPack Sword tool, HUD ScreenGui, Lighting atmosphere, and Luau game scripts.',
    },
    context
  );

  const starterObjects = [
    // Lighting configuration
    {
      filename: 'Lighting.lighting',
      object_data: {
        Name: 'Lighting',
        ClassName: 'Lighting',
        Parent: 'DataModel',
        Properties: {
          Ambient: [0.22, 0.25, 0.32],
          OutdoorAmbient: [0.38, 0.42, 0.52],
          Brightness: 2.4,
          ClockTime: 16.5,
          GeographicLatitude: 41,
          GlobalShadows: true,
          Technology: 'Future',
          ShadowSoftness: 0.25,
          EnvironmentDiffuseScale: 1,
          EnvironmentSpecularScale: 1,
        },
      },
    },
    {
      filename: 'Atmosphere.atmosphere',
      object_data: {
        Name: 'Atmosphere',
        ClassName: 'Atmosphere',
        Parent: 'Lighting',
        Properties: {
          Density: 0.28,
          Offset: 0.1,
          Color: [0.78, 0.85, 0.96],
          Decay: [0.42, 0.52, 0.68],
          Glare: 0.2,
          Haze: 1.4,
        },
      },
    },
    {
      filename: 'Bloom.bloomeffect',
      object_data: {
        Name: 'Bloom',
        ClassName: 'BloomEffect',
        Parent: 'Lighting',
        Properties: {
          Enabled: true,
          Intensity: 0.4,
          Size: 24,
          Threshold: 1.6,
        },
      },
    },

    // Workspace Baseplate & Spawn
    {
      filename: 'Baseplate.part',
      object_data: {
        Name: 'Baseplate',
        ClassName: 'Part',
        Parent: 'Workspace',
        Properties: {
          Anchored: true,
          CanCollide: true,
          Size: [512, 1, 512],
          Position: [0, -0.5, 0],
          Color: [0.24, 0.27, 0.32],
          Material: 'Concrete',
          Transparency: 0,
          Reflectance: 0,
        },
        Attributes: {
          Zone: 'Lobby',
          KillFloor: false,
        },
        Tags: ['Environment', 'Ground'],
      },
    },
    {
      filename: 'SpawnLocation.spawnlocation',
      object_data: {
        Name: 'SpawnLocation',
        ClassName: 'SpawnLocation',
        Parent: 'Workspace',
        Properties: {
          Anchored: true,
          CanCollide: true,
          Neutral: true,
          Duration: 0,
          Size: [10, 1, 10],
          Position: [0, 0.5, 0],
          Color: [0.16, 0.45, 0.88],
          Material: 'SmoothPlastic',
        },
        Attributes: { Stage: 1 },
        Tags: ['Checkpoint'],
      },
    },

    // Obby Course Folder & Platforms
    {
      filename: 'Course.folder',
      object_data: {
        Name: 'Course',
        ClassName: 'Folder',
        Parent: 'Workspace',
      },
    },
    {
      filename: 'StageArch.model',
      object_data: {
        Name: 'StageArch',
        ClassName: 'Model',
        Parent: 'Course',
        ObjectReferences: {
          PrimaryPart: 'ArchTopBeam',
        },
      },
    },
    {
      filename: 'ArchLeftPillar.part',
      object_data: {
        Name: 'ArchLeftPillar',
        ClassName: 'Part',
        Parent: 'StageArch',
        Properties: {
          Anchored: true,
          Size: [2, 14, 2],
          Position: [-7, 7, -14],
          Color: '#2563EB',
          Material: 'Metal',
        },
      },
    },
    {
      filename: 'ArchRightPillar.part',
      object_data: {
        Name: 'ArchRightPillar',
        ClassName: 'Part',
        Parent: 'StageArch',
        Properties: {
          Anchored: true,
          Size: [2, 14, 2],
          Position: [7, 7, -14],
          Color: '#2563EB',
          Material: 'Metal',
        },
      },
    },
    {
      filename: 'ArchTopBeam.part',
      object_data: {
        Name: 'ArchTopBeam',
        ClassName: 'Part',
        Parent: 'StageArch',
        Properties: {
          Anchored: true,
          Size: [16, 2, 2.5],
          Position: [0, 14.5, -14],
          Color: '#38BDF8',
          Material: 'Neon',
        },
      },
    },
    {
      filename: 'JumpPad1.part',
      object_data: {
        Name: 'JumpPad1',
        ClassName: 'Part',
        Parent: 'Course',
        Properties: {
          Anchored: true,
          Size: [8, 1, 8],
          Position: [0, 2, -26],
          Color: [0.22, 0.74, 0.56],
          Material: 'SmoothPlastic',
        },
        Attributes: { BouncePower: 0 },
      },
    },
    {
      filename: 'JumpPad2.part',
      object_data: {
        Name: 'JumpPad2',
        ClassName: 'Part',
        Parent: 'Course',
        Properties: {
          Anchored: true,
          Size: [7, 1, 7],
          Position: [9, 5, -40],
          Color: [0.96, 0.62, 0.14],
          Material: 'SmoothPlastic',
        },
      },
    },
    {
      filename: 'Coin1.part',
      object_data: {
        Name: 'Coin1',
        ClassName: 'Part',
        Parent: 'Course',
        Properties: {
          Anchored: true,
          CanCollide: false,
          Shape: 'Cylinder',
          Size: [0.6, 2.5, 2.5],
          Position: [0, 5.5, -26],
          Orientation: [0, 0, 90],
          Color: [0.98, 0.80, 0.14],
          Material: 'Neon',
        },
        Attributes: { Value: 10 },
        Tags: ['CollectibleCoin'],
      },
    },
    {
      filename: 'GoalPrompt.proximityprompt',
      object_data: {
        Name: 'GoalPrompt',
        ClassName: 'ProximityPrompt',
        Parent: 'JumpPad2',
        Properties: {
          ActionText: 'Claim Victory',
          ObjectText: 'Summit Beacon',
          HoldDuration: 0.5,
          MaxActivationDistance: 12,
          KeyboardKeyCode: 'E',
        },
      },
    },

    // StarterPack Sword Tool
    {
      filename: 'EnergyBlade.tool',
      object_data: {
        Name: 'EnergyBlade',
        ClassName: 'Tool',
        Parent: 'StarterPack',
        Properties: {
          RequiresHandle: true,
          CanBeDropped: true,
          ToolTip: 'Light practice blade',
          GripPos: [0, 0, -1.2],
        },
        Tags: ['Weapon'],
      },
    },
    {
      filename: 'Handle.part',
      object_data: {
        Name: 'Handle',
        ClassName: 'Part',
        Parent: 'EnergyBlade',
        Properties: {
          Anchored: false,
          CanCollide: false,
          Size: [0.8, 0.8, 4],
          Position: [0, 3, 0],
          Color: '#60A5FA',
          Material: 'Neon',
        },
      },
    },
    {
      filename: 'SwordLight.pointlight',
      object_data: {
        Name: 'SwordLight',
        ClassName: 'PointLight',
        Parent: 'Handle',
        Properties: {
          Color: '#60A5FA',
          Brightness: 2,
          Range: 10,
          Shadows: true,
        },
      },
    },

    // ReplicatedStorage ModuleScript & RemoteEvent
    {
      filename: 'GameConfig.modulescript',
      object_data: {
        Name: 'GameConfig',
        ClassName: 'ModuleScript',
        Parent: 'ReplicatedStorage',
        Source: `-- Shared game configuration module
local GameConfig = {
\tGameTitle = "Obby Starter Arena",
\tCoinsPerPickup = 10,
\tVictoryBonus = 100,
\tWalkSpeed = 18,
\tJumpPower = 54,
}

return GameConfig
`,
      },
    },
    {
      filename: 'CoinCollected.remoteevent',
      object_data: {
        Name: 'CoinCollected',
        ClassName: 'RemoteEvent',
        Parent: 'ReplicatedStorage',
      },
    },

    // ServerScriptService GameManager
    {
      filename: 'GameManager.script',
      object_data: {
        Name: 'GameManager',
        ClassName: 'Script',
        Parent: 'ServerScriptService',
        Source: `-- Server GameManager for Obby Starter Arena
local Players = game:GetService("Players")
local CollectionService = game:GetService("CollectionService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local GameConfig = require(ReplicatedStorage:WaitForChild("GameConfig"))
local CoinCollected = ReplicatedStorage:WaitForChild("CoinCollected")

local function setupLeaderstats(player)
\tlocal leaderstats = Instance.new("Folder")
\tleaderstats.Name = "leaderstats"
\tleaderstats.Parent = player

\tlocal coins = Instance.new("IntValue")
\tcoins.Name = "Coins"
\tcoins.Value = 0
\tcoins.Parent = leaderstats

\tlocal stage = Instance.new("IntValue")
\tstage.Name = "Stage"
\tstage.Value = 1
\tstage.Parent = leaderstats
end

Players.PlayerAdded:Connect(function(player)
\tsetupLeaderstats(player)
\tplayer.CharacterAdded:Connect(function(character)
\t\tlocal humanoid = character:WaitForChild("Humanoid")
\t\thumanoid.WalkSpeed = GameConfig.WalkSpeed
\t\thumanoid.JumpPower = GameConfig.JumpPower
\tend)
end)

for _, coin in ipairs(CollectionService:GetTagged("CollectibleCoin")) do
\tif coin:IsA("BasePart") then
\t\tlocal debounce = {}
\t\tcoin.Touched:Connect(function(hit)
\t\t\tlocal player = Players:GetPlayerFromCharacter(hit.Parent)
\t\t\tif not player or debounce[player] then return end
\t\t\tdebounce[player] = true

\t\t\tlocal stats = player:FindFirstChild("leaderstats")
\t\t\tlocal value = coin:GetAttribute("Value") or GameConfig.CoinsPerPickup
\t\t\tif stats and stats:FindFirstChild("Coins") then
\t\t\t\tstats.Coins.Value += value
\t\t\t\tCoinCollected:FireClient(player, stats.Coins.Value)
\t\t\tend

\t\t\ttask.delay(3, function()
\t\t\t\tdebounce[player] = nil
\t\t\tend)
\t\tend)
\tend
end

print("[GameManager] " .. GameConfig.GameTitle .. " initialized.")
`,
      },
    },

    // StarterGui HUD
    {
      filename: 'MainHUD.screengui',
      object_data: {
        Name: 'MainHUD',
        ClassName: 'ScreenGui',
        Parent: 'StarterGui',
        Properties: {
          ResetOnSpawn: false,
          IgnoreGuiInset: false,
          ZIndexBehavior: 'Sibling',
          DisplayOrder: 1,
        },
      },
    },
    {
      filename: 'StatsPanel.frame',
      object_data: {
        Name: 'StatsPanel',
        ClassName: 'Frame',
        Parent: 'MainHUD',
        Properties: {
          Size: [0, 210, 0, 56],
          Position: [0, 20, 0, 20],
          BackgroundColor3: '#0F172A',
          BackgroundTransparency: 0.15,
          BorderSizePixel: 0,
        },
      },
    },
    {
      filename: 'StatsCorner.uicorner',
      object_data: {
        Name: 'StatsCorner',
        ClassName: 'UICorner',
        Parent: 'StatsPanel',
        Properties: {
          CornerRadius: [0, 10],
        },
      },
    },
    {
      filename: 'CoinLabel.textlabel',
      object_data: {
        Name: 'CoinLabel',
        ClassName: 'TextLabel',
        Parent: 'StatsPanel',
        Properties: {
          Size: [1, -24, 1, 0],
          Position: [0, 12, 0, 0],
          BackgroundTransparency: 1,
          Text: 'Coins: 0',
          TextColor3: '#F8FAFC',
          TextSize: 20,
          Font: 'GothamBold',
          TextXAlignment: 'Left',
          TextYAlignment: 'Center',
        },
      },
    },
    {
      filename: 'HudController.localscript',
      object_data: {
        Name: 'HudController',
        ClassName: 'LocalScript',
        Parent: 'MainHUD',
        Source: `-- Client HUD listener
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local CoinCollected = ReplicatedStorage:WaitForChild("CoinCollected")
local coinLabel = script.Parent:WaitForChild("StatsPanel"):WaitForChild("CoinLabel")

CoinCollected.OnClientEvent:Connect(function(totalCoins)
\tcoinLabel.Text = string.format("Coins: %d", totalCoins)
end)
`,
      },
    },
  ];

  for (const item of starterObjects) {
    await executeTool(
      'object_create',
      {
        project_id: projectId,
        filename: item.filename,
        object_data: item.object_data,
      },
      context
    );
  }

  await executeTool(
    'asset_add',
    {
      project_id: projectId,
      name: 'Coin Pickup Sound',
      asset_type: 'audio',
      asset_id: '138081509',
      description: 'Reference audio ID for collectible coin chime.',
    },
    context
  );

  await executeTool('project_validate', { project_id: projectId }, context);
  await executeTool(
    'project_compile',
    { project_id: projectId, output_filename: 'ObbyStarterArena.rbxlx' },
    context
  );

  return projectId;
}

module.exports = { ensureSeedProject };
