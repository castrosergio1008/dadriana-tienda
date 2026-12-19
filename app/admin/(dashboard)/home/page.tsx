import { HomeAssignments } from './HomeAssignments';
import { HomeSelections } from './HomeSelections';

export default function AdminHomePage() {
  return (
    <div className="grid gap-10">
      <HomeSelections />
      <HomeAssignments />
    </div>
  );
}
