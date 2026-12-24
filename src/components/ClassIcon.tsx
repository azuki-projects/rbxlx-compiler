import {
  Box,
  Boxes,
  Camera,
  Code2,
  Cpu,
  FileCode2,
  Folder,
  Globe,
  Hammer,
  Image as ImageIcon,
  Layers,
  Layout,
  Link2,
  MousePointerClick,
  Package,
  Radio,
  Server,
  Sparkles,
  Square,
  Sun,
  Type,
  Users,
  Volume2,
  Wrench,
} from 'lucide-react';

interface ClassIconProps {
  className: string;
  size?: number;
}

export function ClassIcon({ className, size = 15 }: ClassIconProps) {
  const cls = 'shrink-0';
  switch (className) {
    case 'Workspace':
    case 'DataModel':
      return <Globe size={size} className={`${cls} text-sky-400`} />;
    case 'Players':
    case 'Teams':
      return <Users size={size} className={`${cls} text-indigo-300`} />;
    case 'Lighting':
    case 'Atmosphere':
    case 'Sky':
    case 'PointLight':
    case 'SpotLight':
    case 'SurfaceLight':
    case 'BloomEffect':
    case 'BlurEffect':
    case 'ColorCorrectionEffect':
    case 'SunRaysEffect':
      return <Sun size={size} className={`${cls} text-amber-400`} />;
    case 'ServerScriptService':
      return <Server size={size} className={`${cls} text-slate-300`} />;
    case 'ServerStorage':
    case 'ReplicatedStorage':
    case 'ReplicatedFirst':
      return <Package size={size} className={`${cls} text-violet-300`} />;
    case 'StarterGui':
    case 'ScreenGui':
    case 'SurfaceGui':
    case 'BillboardGui':
      return <Layout size={size} className={`${cls} text-teal-400`} />;
    case 'StarterPack':
      return <Hammer size={size} className={`${cls} text-orange-300`} />;
    case 'StarterPlayer':
    case 'StarterPlayerScripts':
    case 'StarterCharacterScripts':
      return <Cpu size={size} className={`${cls} text-blue-300`} />;
    case 'SoundService':
    case 'Sound':
      return <Volume2 size={size} className={`${cls} text-pink-300`} />;
    case 'Folder':
    case 'Configuration':
      return <Folder size={size} className={`${cls} text-slate-400`} />;
    case 'Model':
      return <Boxes size={size} className={`${cls} text-sky-300`} />;
    case 'Part':
    case 'WedgePart':
    case 'CornerWedgePart':
    case 'TrussPart':
    case 'MeshPart':
    case 'SpawnLocation':
    case 'Seat':
    case 'VehicleSeat':
      return <Box size={size} className={`${cls} text-blue-400`} />;
    case 'Tool':
    case 'Accessory':
      return <Wrench size={size} className={`${cls} text-amber-300`} />;
    case 'Script':
      return <FileCode2 size={size} className={`${cls} text-emerald-400`} />;
    case 'LocalScript':
      return <Code2 size={size} className={`${cls} text-cyan-400`} />;
    case 'ModuleScript':
      return <FileCode2 size={size} className={`${cls} text-indigo-400`} />;
    case 'Frame':
    case 'CanvasGroup':
    case 'ScrollingFrame':
      return <Square size={size} className={`${cls} text-slate-300`} />;
    case 'TextLabel':
    case 'TextButton':
    case 'TextBox':
      return <Type size={size} className={`${cls} text-sky-200`} />;
    case 'ImageLabel':
    case 'ImageButton':
    case 'Decal':
    case 'Texture':
      return <ImageIcon size={size} className={`${cls} text-teal-300`} />;
    case 'WeldConstraint':
    case 'Weld':
    case 'Motor6D':
    case 'Attachment':
      return <Link2 size={size} className={`${cls} text-orange-400`} />;
    case 'ProximityPrompt':
    case 'ClickDetector':
      return <MousePointerClick size={size} className={`${cls} text-amber-300`} />;
    case 'RemoteEvent':
    case 'RemoteFunction':
    case 'BindableEvent':
    case 'BindableFunction':
      return <Radio size={size} className={`${cls} text-yellow-300`} />;
    case 'Camera':
      return <Camera size={size} className={`${cls} text-slate-300`} />;
    case 'ParticleEmitter':
    case 'Beam':
    case 'Trail':
    case 'Fire':
    case 'Smoke':
    case 'Sparkles':
    case 'Highlight':
      return <Sparkles size={size} className={`${cls} text-rose-300`} />;
    default:
      return <Layers size={size} className={`${cls} text-slate-400`} />;
  }
}
