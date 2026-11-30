'use client';
// Solar-Lead file (not copied from VAB). Material UI's Box typed for what the
// viewer uses it for. Its own type, combined with React 19 and the 3D
// elements of react-three-fiber, is too large for TypeScript to work out.
import * as React from 'react';
import MuiBox from '@mui/material/Box';

type BoxProps = React.HTMLAttributes<HTMLDivElement> & {
  /** Material UI style object. */
  sx?: Record<string, unknown>;
  component?: React.ElementType;
} & React.RefAttributes<HTMLDivElement> & {
  /** data-* attributes the viewer sets for testing. */
  [data: `data-${string}`]: string | undefined;
};

export const Box = MuiBox as unknown as React.FC<BoxProps>;
