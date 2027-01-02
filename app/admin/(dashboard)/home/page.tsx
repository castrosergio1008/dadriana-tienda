import { HomeAssignments } from './HomeAssignments';
import { HomeContactConfig } from './HomeContactConfig';
import { HomeSelections } from './HomeSelections';

export default function AdminHomePage() {
  return (
    <div className="grid gap-10">
      <HomeContactConfig />
      <HomeSelections />
      <HomeAssignments />
    </div>
  );
}
