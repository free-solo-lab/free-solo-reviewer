import { t } from '../../shared/i18n';
import { Icon, type IconName } from '../icons';
/** The views of one item, such as a scenario or a test: what it does, its code, its diagram. */
export type ItemView = 'description' | 'code' | 'diagram';
export type ViewOptions<View extends string = ItemView> = readonly (readonly [View, string])[];
const itemViews: ViewOptions = [
  ['description', t('Description')],
  ['code', t('Code')],
  ['diagram', t('Diagram')],
];

/** A segmented switch between the views; the diagram is off when nothing can be drawn. */
export function ViewSwitch<View extends string = ItemView>({
  view,
  onView,
  label,
  diagram = true,
  options,
  icons,
  disabled,
}: {
  view: View;
  onView: (view: View) => void;
  label: string;
  diagram?: boolean;
  options?: ViewOptions<View>;
  /** Shows each view as its icon; the name stays as the tooltip and the accessible name. */
  icons?: Partial<Record<View, IconName>>;
  disabled?: readonly View[];
}) {
  const choices = options ?? (itemViews as ViewOptions<View>);
  return (
    <div
      className={`view-switch${icons ? ' view-switch-icons' : ''}`}
      role="tablist"
      aria-label={label}
    >
      {choices.map(([id, title]) => (
        <button
          key={id}
          role="tab"
          aria-selected={view === id}
          aria-label={icons?.[id] ? title : undefined}
          title={icons?.[id] ? title : undefined}
          disabled={(id === 'diagram' && !diagram) || disabled?.includes(id)}
          className={view === id ? 'active' : undefined}
          onClick={() => onView(id)}
        >
          {icons?.[id] ? <Icon name={icons[id]!} size={16} /> : title}
        </button>
      ))}
    </div>
  );
}
