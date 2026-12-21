import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Button } from './Button'
import { EmptyState, ErrorState, SegmentedControl, ThemeSwatch } from './kit'

describe('component kit', () => {
  it('busy buttons are disabled and announce it', () => {
    render(<Button busy>Save</Button>)
    const b = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement
    expect(b.disabled).toBe(true)
    expect(b.getAttribute('aria-busy')).toBe('true')
  })

  it('segmented control reports the chosen value', () => {
    const onChange = vi.fn()
    render(<SegmentedControl label="Mode" value="dark" onChange={onChange} options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />)
    expect((screen.getByLabelText('Dark') as HTMLInputElement).checked).toBe(true)
    fireEvent.click(screen.getByLabelText('Light'))
    expect(onChange).toHaveBeenCalledWith('light')
  })

  it('theme swatch is a radio with its name', () => {
    const onSelect = vi.fn()
    render(<ThemeSwatch group="theme" themeKey="dusk" name="Dusk" tier="Free" checked={false} onSelect={onSelect} />)
    fireEvent.click(screen.getByRole('radio', { name: /Dusk/ }))
    expect(onSelect).toHaveBeenCalledOnce()
  })

  it('empty and error states carry their action', () => {
    const retry = vi.fn()
    render(<><EmptyState title="Nothing here yet." /><ErrorState message="Couldn’t load." onRetry={retry} /></>)
    expect(screen.getByText('Nothing here yet.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(retry).toHaveBeenCalledOnce()
  })
})
