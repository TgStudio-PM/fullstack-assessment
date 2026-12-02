import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Check, ChevronDown } from 'lucide-react';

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
  const container = useRef<HTMLDivElement>(null);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const menuId = `${id}-options`;
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value));
  const open = activeIndex !== null && !disabled;

  useEffect(() => {
    if (!open) return;
    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !container.current?.contains(event.target)) setActiveIndex(null);
    }
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const highlighted = container.current?.querySelector('[data-highlighted]');
    highlighted?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  function select(index: number) {
    const option = options[index];
    if (option) onChange(option.value);
    setActiveIndex(null);
  }

  function handleKey(event: KeyboardEvent<HTMLButtonElement>) {
    switch (event.key) {
      case 'Enter':
      case ' ':
        event.preventDefault();
        if (activeIndex === null) setActiveIndex(selectedIndex);
        else select(activeIndex);
        return;
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault();
        const offset = event.key === 'ArrowDown' ? 1 : -1;
        const next = activeIndex === null ? selectedIndex : activeIndex + offset;
        setActiveIndex(Math.min(options.length - 1, Math.max(0, next)));
        return;
      }
      case 'Home':
      case 'End':
        event.preventDefault();
        setActiveIndex(event.key === 'Home' ? 0 : options.length - 1);
        return;
      case 'Escape':
        if (open) event.preventDefault();
        setActiveIndex(null);
        return;
      case 'Tab':
        if (activeIndex !== null) select(activeIndex);
    }
  }

  return (
    <div className="control">
      <label htmlFor={id} id={`${id}-label`}>{label}</label>
      <div className="select-area" ref={container}>
        <button id={id} type="button" role="combobox" className="select-trigger"
          aria-labelledby={`${id}-label ${id}-value`} aria-describedby={descriptionId} aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          aria-activedescendant={open ? `${menuId}-${activeIndex}` : undefined}
          disabled={disabled} onBlur={() => setActiveIndex(null)} onKeyDown={handleKey}
          onClick={() => setActiveIndex(open ? null : selectedIndex)}>
          <span id={`${id}-value`} className="select-value">{options[selectedIndex]?.label}</span>
          <ChevronDown className="select-chevron" size={15} aria-hidden="true" />
        </button>
        {open && (
          <ul id={menuId} role="listbox" aria-labelledby={`${id}-label`} className="select-menu">
            {options.map((option, index) => (
              <li id={`${menuId}-${index}`} key={option.value} className="select-option"
                role="option" aria-selected={option.value === value}
                data-highlighted={index === activeIndex ? '' : undefined}
                onMouseDown={(event) => event.preventDefault()} onClick={() => select(index)}>
                <span>{option.label}</span>
                {option.value === value && <Check className="select-check" size={15} aria-hidden="true" />}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
