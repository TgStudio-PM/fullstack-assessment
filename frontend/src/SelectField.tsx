import * as Select from '@radix-ui/react-select';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';

type Option = { value: string; label: string };

export function SelectField({ id, label, value, options, onChange, disabled, descriptionId }: {
  id: string;
  label: string;
  value: string;
  options: Option[];
  onChange: (value: string) => void;
  disabled?: boolean;
  descriptionId?: string;
}) {
  return (
    <div className="control">
      <label htmlFor={id} id={`${id}-label`}>{label}</label>
      <Select.Root value={value} onValueChange={onChange} disabled={disabled}>
        <Select.Trigger id={id} className="select-trigger"
          aria-labelledby={`${id}-label`} aria-describedby={descriptionId}>
          <span className="select-value"><Select.Value /></span>
          <Select.Icon asChild><ChevronDown className="select-chevron" size={15} /></Select.Icon>
        </Select.Trigger>
        <Select.Portal>
          <Select.Content className="select-menu" position="popper" align="start" sideOffset={6} collisionPadding={12}>
            <Select.ScrollUpButton className="select-scroll"><ChevronUp size={15} /></Select.ScrollUpButton>
            <Select.Viewport className="select-options">
              {options.map((option) => (
                <Select.Item key={option.value} value={option.value} className="select-option">
                  <Select.ItemText>{option.label}</Select.ItemText>
                  <Select.ItemIndicator className="select-check"><Check size={15} /></Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.Viewport>
            <Select.ScrollDownButton className="select-scroll"><ChevronDown size={15} /></Select.ScrollDownButton>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
    </div>
  );
}
