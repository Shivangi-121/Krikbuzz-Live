import { PlayerCard } from './PlayerCard';

interface SquadPlayer {
  id: string;
  name: string;
  role?: string | null;
  statLabel?: string;
  statValue?: string;
  imageUrl?: string | null;
}

interface PlayingXIProps {
  teamName: string;
  players: SquadPlayer[];
}

export function PlayingXI({ teamName, players }: PlayingXIProps) {
  if (players.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-800/80 bg-[#0b1324]/80 p-5 text-xs text-slate-400">
        Squad information is currently unavailable for {teamName}.
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-slate-800/90 bg-[#0b1324]/95 p-5">
      <h3 className="text-sm font-extrabold tracking-wide text-white uppercase">{teamName}</h3>
      <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
        {players.map((player) => (
          <PlayerCard
            key={player.id}
            name={player.name}
            team={teamName}
            role={player.role}
            statLabel={player.statLabel}
            statValue={player.statValue}
            imageUrl={player.imageUrl}
          />
        ))}
      </div>
    </div>
  );
}
