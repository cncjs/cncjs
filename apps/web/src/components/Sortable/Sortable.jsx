/* eslint consistent-return: 0 */
import PropTypes from 'prop-types';
import React, { Component } from 'react';
import SortableJS from 'sortablejs';

// Shared by all instances so items can be moved between lists (see `group` option)
const store = {
  nextSibling: null,
  activeComponent: null
};

const EVENT_NAMES = [
  'onChoose',
  'onStart',
  'onEnd',
  'onAdd',
  'onUpdate',
  'onSort',
  'onRemove',
  'onFilter',
  'onMove',
  'onClone'
];

/**
 * Thin React wrapper over sortablejs (replaces react-sortablejs 1.x).
 *
 * The DOM is reverted after every drop and the new order is reported through
 * `onChange(order)` (`order` = `data-widget-id`-style ids from `options.dataIdAttr`),
 * so React stays the single source of truth for the list.
 */
class Sortable extends Component {
    static propTypes = {
      options: PropTypes.object,
      onChange: PropTypes.func,
      tag: PropTypes.oneOfType([
        PropTypes.string,
        PropTypes.func
      ])
    };

    static defaultProps = {
      options: {},
      tag: 'div'
    };

    sortable = null;

    node = null;

    componentDidMount() {
      const options = { ...this.props.options };

      EVENT_NAMES.forEach((name) => {
        const eventHandler = options[name];

        options[name] = (...params) => {
          const [evt] = params;

          if (name === 'onChoose') {
            store.nextSibling = evt.item.nextElementSibling;
            store.activeComponent = this;
          } else if ((name === 'onAdd' || name === 'onUpdate') && this.props.onChange) {
            const items = this.sortable.toArray();
            const remote = store.activeComponent;
            const remoteItems = remote.sortable.toArray();

            const referenceNode = (store.nextSibling && store.nextSibling.parentNode !== null) ? store.nextSibling : null;
            evt.from.insertBefore(evt.item, referenceNode);
            if (remote !== this) {
              const remoteOptions = remote.props.options || {};

              if ((typeof remoteOptions.group === 'object') && (remoteOptions.group.pull === 'clone')) {
                // Remove the node with the same data-reactid
                evt.item.parentNode.removeChild(evt.item);
              }

              remote.props.onChange && remote.props.onChange(remoteItems, remote.sortable, evt);
            }

            this.props.onChange && this.props.onChange(items, this.sortable, evt);
          }

          if (evt.type === 'move') {
            const [moveEvt, originalEvent] = params;
            return eventHandler ? eventHandler(moveEvt, originalEvent) : true;
          }

          setTimeout(() => {
            eventHandler && eventHandler(evt);
          }, 0);
        };
      });

      this.sortable = SortableJS.create(this.node, options);
    }

    shouldComponentUpdate(nextProps) {
      // Without onChange the list is uncontrolled: do not let React re-render it
      return !!nextProps.onChange;
    }

    componentWillUnmount() {
      if (this.sortable) {
        this.sortable.destroy();
        this.sortable = null;
      }
    }

    render() {
      const {
        tag: Tag,
        options, // eslint-disable-line no-unused-vars
        onChange, // eslint-disable-line no-unused-vars
        ...props
      } = this.props;

      return (
        <Tag
          {...props}
          ref={(node) => {
            this.node = node;
          }}
        />
      );
    }
}

export default Sortable;
