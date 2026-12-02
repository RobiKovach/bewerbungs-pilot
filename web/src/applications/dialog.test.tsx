import { describe, it, expect } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useDialog } from './dialog';

// 0.18.0 keyboard pass: every window takes the focus when it opens, Escape closes it (unless it is busy) and the focus
// goes back to the button that opened it.
function Win({ canClose, onClose, autoFocusInput = false }: { canClose: boolean; onClose: () => void; autoFocusInput?: boolean }) {
  const { dialogProps } = useDialog<HTMLDivElement>(onClose, canClose);
  return (
    <div {...dialogProps} role="dialog" aria-label="Window">
      <input aria-label="Field" autoFocus={autoFocusInput} />
      <button type="button" onClick={onClose}>Cancel</button>
    </div>
  );
}

function Page({ canClose = true, autoFocusInput = false }: { canClose?: boolean; autoFocusInput?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Open</button>
      {open ? <Win canClose={canClose} onClose={() => setOpen(false)} autoFocusInput={autoFocusInput} /> : null}
    </>
  );
}

describe('useDialog', () => {
  it('moves the focus into the window, closes on Escape and gives the focus back to the opener', async () => {
    const user = userEvent.setup();
    render(<Page />);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(screen.getByRole('dialog')).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
  });

  it('Escape inside a field closes too; Cancel gives the focus back as well', async () => {
    const user = userEvent.setup();
    render(<Page />);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.click(screen.getByRole('textbox', { name: 'Field' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
  });

  it('a busy window stays open on Escape', async () => {
    const user = userEvent.setup();
    render(<Page canClose={false} />);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('keeps the focus on a field the window focused itself, and still gives it back to the opener', async () => {
    const user = userEvent.setup();
    render(<Page autoFocusInput />);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(screen.getByRole('textbox', { name: 'Field' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
  });
});
