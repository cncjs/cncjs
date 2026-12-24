/* eslint-env jest */
import Tool from '../Tool';

jest.mock('app/components/Buttons', () => ({ Button: 'Button' }));
jest.mock('app/components/Dropdown', () => ({ __esModule: true, default: 'Dropdown', MenuItem: 'MenuItem' }));
jest.mock('app/components/Image', () => 'Image');
jest.mock('app/components/Tooltip', () => ({ Tooltip: 'Tooltip' }));
jest.mock('app/lib/i18n', () => ({ _: text => text }));
jest.mock('../images/pin.svg', () => 'pin.svg', { virtual: true });
jest.mock('../index.styl', () => ({}));

const createProps = (toolProbeCustomCommands) => ({
  state: { toolConfig: { toolProbeCustomCommands } },
  actions: {}
});

/**
 * @brief Creates the Tool component without rendering it.
 * @param state - the component state to start from
 * @return the component
 */
const createTool = (state) => {
  const tool = new Tool(createProps(''));
  tool.setState = (changes) => {
    tool.state = { ...tool.state, ...changes };
  };
  tool.setState(state);
  return tool;
};

test('shows the custom tool probe commands of the tool configuration', () => {
  const tool = createTool({ isToolProbeCustomCommandsEditable: false });

  tool.componentWillReceiveProps(createProps('G38.2 Z-10 F50'));

  expect(tool.state.toolProbeCustomCommands).toBe('G38.2 Z-10 F50');
});

test('keeps the text being edited when a controller state update arrives', () => {
  const tool = createTool({
    isToolProbeCustomCommandsEditable: true,
    toolProbeCustomCommands: 'G38.2 Z-10 F5'
  });

  tool.componentWillReceiveProps(createProps('G38.2 Z-10 F50'));

  expect(tool.state.toolProbeCustomCommands).toBe('G38.2 Z-10 F5');
});
